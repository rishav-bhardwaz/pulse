export type Params = Record<string, string | string[] | undefined>;

/**
 * The route template for a pathname, from the App Router's params:
 * `/orders/8812/items/3` with `{ id: "8812", item: "3" }` becomes
 * `/orders/[id]/items/[item]`; catch-alls become `[...slug]`. Templates keep
 * per-route dashboards to a handful of rows instead of one per URL.
 */
export function templateFromParams(pathname: string, params: Params | null | undefined): string {
  if (!params) return pathname;
  const segments = pathname.split("/");
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) continue;
      const encoded = value.map(encodeURIComponent);
      for (let i = 1; i + encoded.length <= segments.length; i++) {
        if (encoded.every((v, j) => segments[i + j] === v || segments[i + j] === value[j])) {
          segments.splice(i, encoded.length, `[...${name}]`);
          break;
        }
      }
    } else {
      const i = segments.findIndex(
        (s, idx) => idx > 0 && (s === value || s === encodeURIComponent(value)),
      );
      if (i > 0) segments[i] = `[${name}]`;
    }
  }
  return segments.join("/") || "/";
}
