// Pagination helpers following the project-wide convention:
// ?page=1&limit=20 -> { items, page, limit, total }
export interface PaginationParams {
  page: number;
  limit: number;
  skip: number;
}

export function parsePagination(query: Record<string, unknown>): PaginationParams {
  const pageRaw = parseInt(String(query.page ?? '1'), 10);
  const limitRaw = parseInt(String(query.limit ?? '20'), 10);

  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 100) : 20;

  return { page, limit, skip: (page - 1) * limit };
}

export function paginatedResponse<T>(
  items: T[],
  total: number,
  { page, limit }: PaginationParams
) {
  return { items, page, limit, total };
}
