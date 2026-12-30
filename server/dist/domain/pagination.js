export function paginateRecords(items, page = 1, perPage = 20) {
    const current = Math.max(1, page);
    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / perPage));
    const bounded = Math.min(current, totalPages);
    const start = (bounded - 1) * perPage;
    return {
        items: items.slice(start, start + perPage),
        total,
        totalPages,
        page: bounded,
    };
}
//# sourceMappingURL=pagination.js.map