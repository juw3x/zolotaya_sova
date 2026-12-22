import { CategoryBlock, Product, Store } from './data';

const RAW_API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');

export const API_ENABLED = RAW_API_URL.length > 0;
export type ServerOrderStatus = 'accepted' | 'pouring' | 'ready' | 'completed' | 'cancelled';

export interface OrderCreatePayload {
  store_id: number;
  pickup_time: string;
  items: { product_id: number; volume_liters: number; quantity: number }[];
  snacks: { snack_id: number; quantity: number }[];
}

export interface ServerOrder {
  id: number;
  order_code: string;
  store_id: number;
  store_name: string;
  store_address: string;
  status: ServerOrderStatus;
  pickup_time: string;
  total_price: number;
}

const REQUEST_TIMEOUT_MS = 10000;

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_ENABLED) {
    throw new Error('EXPO_PUBLIC_API_URL не задан');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(`${RAW_API_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      let detail = `Ошибка сервера (${res.status})`;
      try {
        const body = await res.json();
        if (typeof body?.detail === 'string' && body.detail.trim()) {
          detail = body.detail;
        }
      } catch {
        // Тело ответа не JSON — оставляем стандартное сообщение со статусом
      }
      throw new Error(detail);
    }

    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Превышено время ожидания ответа от сервера');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

export function fetchStores(): Promise<Store[]> {
  return requestJson<Store[]>('/api/stores');
}

export function fetchCatalog(storeId: number): Promise<CategoryBlock[]> {
  return requestJson<CategoryBlock[]>(`/api/catalog?store_id=${encodeURIComponent(String(storeId))}`);
}

export function fetchWheelRecommendations(mood: string, storeId: number): Promise<Product[]> {
  const qs = `mood=${encodeURIComponent(mood)}&store_id=${encodeURIComponent(String(storeId))}`;
  return requestJson<Product[]>(`/api/wheel?${qs}`);
}

export function createOrder(payload: OrderCreatePayload): Promise<ServerOrder> {
  return requestJson<ServerOrder>('/api/orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchOrder(orderCode: string): Promise<ServerOrder> {
  return requestJson<ServerOrder>(`/api/orders/${encodeURIComponent(orderCode)}`);
}
