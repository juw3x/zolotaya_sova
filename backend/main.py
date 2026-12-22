from contextlib import asynccontextmanager
import os
import secrets
from typing import Dict, List, Optional, Set

from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, Field, field_validator

ALLOWED_DRAFT_VOLUMES = {0.5, 1.0, 1.5}
ALLOWED_STATUSES = {"accepted", "pouring", "ready", "completed", "cancelled"}
STATUS_TRANSITIONS: Dict[str, Set[str]] = {
    "accepted": {"pouring", "cancelled"},
    "pouring": {"ready", "cancelled"},
    "ready": {"completed", "cancelled"},
    "completed": set(),
    "cancelled": set(),
}
DEFAULT_ALLOWED_ORIGINS = [
    "http://localhost:8081",
    "http://localhost:19006",
    "http://localhost:3000",
]
MAX_ORDER_CODE_ATTEMPTS = 10

_pool: Optional[ConnectionPool] = None


def _parse_allowed_origins() -> List[str]:
    raw = os.getenv("ALLOWED_ORIGINS", "")
    origins = [item.strip() for item in raw.split(",") if item.strip() and item.strip() != "*"]
    return origins or DEFAULT_ALLOWED_ORIGINS


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _pool
    database_url = os.getenv("DATABASE_URL", "").strip()
    if not database_url:
        raise RuntimeError("DATABASE_URL environment variable is not set")
    _pool = ConnectionPool(
        conninfo=database_url,
        min_size=1,
        max_size=10,
        kwargs={"row_factory": dict_row},
        open=True,
    )
    try:
        yield
    finally:
        _pool.close()
        _pool = None


app = FastAPI(title="Zolotaya Sova API", version="1.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_parse_allowed_origins(),
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["Content-Type", "X-Admin-Token"],
)


def get_conn():
    if _pool is None:
        raise HTTPException(status_code=503, detail="Пул соединений с БД не инициализирован")
    return _pool.connection()


def _generate_order_code() -> str:
    return f"SOVA-{secrets.token_hex(3).upper()}"


def _ensure_store_exists(cur, store_id: int) -> dict:
    cur.execute("SELECT id, name, address FROM stores WHERE id = %s", (store_id,))
    store = cur.fetchone()
    if not store:
        raise HTTPException(status_code=404, detail=f"Магазин {store_id} не найден")
    return store


def _resolve_packaged_volume(container_type: str, subtitle: Optional[str]) -> float:
    if container_type == "glass":
        return 0.5
    if container_type == "pet":
        sub = subtitle or ""
        return 1.0 if ("1,0" in sub or "1.0" in sub) else 1.5
    return 1.0


def _format_product(row: dict) -> dict:
    snack_id = row.pop("pairing_snack_id", None)
    snack_name = row.pop("pairing_snack_name", None)
    snack_price = row.pop("pairing_snack_price", None)
    product = dict(row)
    if product.get("abv") is not None:
        product["abv"] = float(product["abv"])
    if product.get("og") is not None:
        product["og"] = float(product["og"])
    product["visual"] = product.get("visual_config")
    product["pairing"] = (
        {"id": snack_id, "name": snack_name, "price": snack_price}
        if snack_id is not None and snack_name is not None and snack_price is not None
        else None
    )
    return product


def _format_order_item(row: dict) -> dict:
    item = dict(row)
    if item.get("volume_liters") is not None:
        item["volume_liters"] = float(item["volume_liters"])
    return item


class OrderItemIn(BaseModel):
    product_id: int = Field(gt=0)
    volume_liters: float = Field(default=0.5, gt=0, le=50)
    quantity: int = Field(default=1, gt=0, le=100)


class SnackItemIn(BaseModel):
    snack_id: int = Field(gt=0)
    quantity: int = Field(default=1, gt=0, le=100)


class OrderCreate(BaseModel):
    store_id: int = Field(gt=0)
    pickup_time: str = Field(min_length=1, max_length=40)
    items: List[OrderItemIn] = Field(default_factory=list)
    snacks: List[SnackItemIn] = Field(default_factory=list)

    @field_validator("pickup_time")
    @classmethod
    def strip_pickup_time(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Укажите время самовывоза")
        return cleaned


class StatusUpdate(BaseModel):
    status: str


@app.get("/api/health")
def health():
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT 1")
            cur.fetchone()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"БД недоступна: {exc}") from exc
    return {"status": "ok"}


@app.get("/api/stores")
def list_stores():
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT * FROM stores ORDER BY id")
        return cur.fetchall()


@app.get("/api/catalog")
def get_catalog(store_id: int = Query(default=1, gt=0)):
    with get_conn() as conn, conn.cursor() as cur:
        _ensure_store_exists(cur, store_id)
        cur.execute("SELECT * FROM categories ORDER BY sort_order")
        categories = cur.fetchall()
        cur.execute(
            """
            SELECT p.*,
                   COALESCE(si.in_stock, TRUE) AS in_stock,
                   sn.name AS pairing_snack_name,
                   sn.price AS pairing_snack_price
            FROM products p
            LEFT JOIN store_inventory si
              ON si.product_id = p.id AND si.store_id = %s
            LEFT JOIN snacks sn
              ON sn.id = p.pairing_snack_id
            ORDER BY p.category_id, p.id
            """,
            (store_id,),
        )
        products = [_format_product(row) for row in cur.fetchall()]
    by_cat: Dict[int, List[dict]] = {}
    for p in products:
        by_cat.setdefault(p["category_id"], []).append(p)
    return [{**c, "products": by_cat.get(c["id"], [])} for c in categories]


@app.get("/api/wheel")
def wheel_recommend(mood: str = Query(min_length=1, max_length=40), store_id: int = Query(default=1, gt=0)):
    with get_conn() as conn, conn.cursor() as cur:
        _ensure_store_exists(cur, store_id)
        cur.execute(
            """
            SELECT p.*,
                   COALESCE(si.in_stock, TRUE) AS in_stock,
                   sn.name AS pairing_snack_name,
                   sn.price AS pairing_snack_price
            FROM products p
            LEFT JOIN store_inventory si
              ON si.product_id = p.id AND si.store_id = %s
            LEFT JOIN snacks sn
              ON sn.id = p.pairing_snack_id
            WHERE COALESCE(si.in_stock, TRUE) = TRUE
              AND %s = ANY(p.mood_tags)
            ORDER BY RANDOM()
            LIMIT 4
            """,
            (store_id, mood.strip()),
        )
        return [_format_product(row) for row in cur.fetchall()]


@app.post("/api/orders")
def create_order(payload: OrderCreate):
    if not payload.items and not payload.snacks:
        raise HTTPException(status_code=400, detail="Корзина пуста")

    with get_conn() as conn, conn.cursor() as cur:
        store = _ensure_store_exists(cur, payload.store_id)

        total = 0
        resolved_items = []
        for item in payload.items:
            cur.execute(
                """
                SELECT p.id, p.name, p.subtitle, p.base_price, p.is_draft, p.container_type,
                       COALESCE(si.in_stock, TRUE) AS in_stock
                FROM products p
                LEFT JOIN store_inventory si
                  ON si.product_id = p.id AND si.store_id = %s
                WHERE p.id = %s
                """,
                (payload.store_id, item.product_id),
            )
            prod = cur.fetchone()
            if not prod:
                raise HTTPException(status_code=404, detail=f"Товар {item.product_id} не найден")
            if not prod["in_stock"]:
                raise HTTPException(
                    status_code=409,
                    detail=f"Товар «{prod['name']}» отсутствует в выбранном магазине",
                )
            if prod["is_draft"]:
                vol = round(item.volume_liters, 1)
                if vol not in ALLOWED_DRAFT_VOLUMES:
                    raise HTTPException(
                        status_code=400,
                        detail="Недопустимый объём розлива. Доступны: 0.5, 1.0, 1.5 л",
                    )
                unit_price = round(prod["base_price"] * vol)
            else:
                vol = _resolve_packaged_volume(prod["container_type"], prod["subtitle"])
                unit_price = prod["base_price"]
            total += unit_price * item.quantity
            resolved_items.append((prod["id"], prod["name"], vol, item.quantity, unit_price))

        resolved_snacks = []
        for snack_in in payload.snacks:
            cur.execute("SELECT id, name, price FROM snacks WHERE id = %s", (snack_in.snack_id,))
            snack = cur.fetchone()
            if not snack:
                raise HTTPException(status_code=404, detail=f"Закуска {snack_in.snack_id} не найдена")
            total += snack["price"] * snack_in.quantity
            resolved_snacks.append((snack["id"], snack["name"], snack_in.quantity, snack["price"]))

        order = None
        for _ in range(MAX_ORDER_CODE_ATTEMPTS):
            code = _generate_order_code()
            cur.execute("SAVEPOINT insert_order_sp")
            try:
                cur.execute(
                    """
                    INSERT INTO orders (order_code, store_id, pickup_time, total_price)
                    VALUES (%s, %s, %s, %s)
                    RETURNING *
                    """,
                    (code, payload.store_id, payload.pickup_time, total),
                )
                order = cur.fetchone()
                cur.execute("RELEASE SAVEPOINT insert_order_sp")
                break
            except psycopg.errors.UniqueViolation:
                cur.execute("ROLLBACK TO SAVEPOINT insert_order_sp")
                continue

        if order is None:
            raise HTTPException(status_code=503, detail="Не удалось сгенерировать уникальный номер заказа")

        items_out = []
        for pid, pname, vol, qty, price in resolved_items:
            cur.execute(
                """
                INSERT INTO order_items (order_id, product_id, volume_liters, quantity, price_per_unit)
                VALUES (%s, %s, %s, %s, %s)
                RETURNING *
                """,
                (order["id"], pid, vol, qty, price),
            )
            inserted = _format_order_item(cur.fetchone())
            inserted["product_name"] = pname
            items_out.append(inserted)

        snacks_out = []
        for sid, sname, qty, price in resolved_snacks:
            cur.execute(
                """
                INSERT INTO order_snacks (order_id, snack_id, quantity, price_per_unit)
                VALUES (%s, %s, %s, %s)
                RETURNING *
                """,
                (order["id"], sid, qty, price),
            )
            inserted = dict(cur.fetchone())
            inserted["snack_name"] = sname
            snacks_out.append(inserted)

        conn.commit()

    order["store_name"] = store["name"]
    order["store_address"] = store["address"]
    order["items"] = items_out
    order["snacks"] = snacks_out
    return order


@app.get("/api/orders/{order_code}")
def get_order(order_code: str):
    normalized_code = order_code.strip().upper()
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT o.*, s.name AS store_name, s.address AS store_address
            FROM orders o
            JOIN stores s ON s.id = o.store_id
            WHERE o.order_code = %s
            """,
            (normalized_code,),
        )
        order = cur.fetchone()
        if not order:
            raise HTTPException(status_code=404, detail="Заказ не найден")
        cur.execute(
            """
            SELECT oi.*, p.name AS product_name
            FROM order_items oi
            JOIN products p ON p.id = oi.product_id
            WHERE oi.order_id = %s
            """,
            (order["id"],),
        )
        order["items"] = [_format_order_item(row) for row in cur.fetchall()]
        cur.execute(
            """
            SELECT os.*, sn.name AS snack_name
            FROM order_snacks os
            JOIN snacks sn ON sn.id = os.snack_id
            WHERE os.order_id = %s
            """,
            (order["id"],),
        )
        order["snacks"] = cur.fetchall()
        return order


@app.patch("/api/orders/{order_code}/status")
def update_order_status(
    order_code: str,
    body: StatusUpdate,
    x_admin_token: Optional[str] = Header(default=None, alias="X-Admin-Token"),
):
    admin_token = os.getenv("ADMIN_API_TOKEN", "").strip()
    if not admin_token:
        raise HTTPException(status_code=503, detail="Административный токен не настроен на сервере")
    if not x_admin_token or not secrets.compare_digest(x_admin_token, admin_token):
        raise HTTPException(status_code=401, detail="Неверный или отсутствующий токен доступа")

    if body.status not in ALLOWED_STATUSES:
        raise HTTPException(status_code=400, detail="Недопустимый статус")

    normalized_code = order_code.strip().upper()
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id, status FROM orders WHERE order_code = %s FOR UPDATE",
            (normalized_code,),
        )
        existing = cur.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Заказ не найден")

        current_status = existing["status"]
        if body.status != current_status and body.status not in STATUS_TRANSITIONS[current_status]:
            raise HTTPException(
                status_code=409,
                detail=f"Недопустимый переход статуса: {current_status} -> {body.status}",
            )

        cur.execute(
            "UPDATE orders SET status = %s WHERE id = %s RETURNING *",
            (body.status, existing["id"]),
        )
        updated = cur.fetchone()
        conn.commit()
        return updated
