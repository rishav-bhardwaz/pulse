import { useRouteTemplate } from "@rishav-bhardwaz/pulse-react";
import { type MouseEvent, type ReactNode, useEffect, useState } from "react";

/** A deliberately small router: enough to have client-side navigations. */
export function usePath(): [string, (to: string) => void] {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const onPop = () => setPath(location.pathname);
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  const navigate = (to: string) => {
    history.pushState(null, "", to);
    setPath(to);
  };
  return [path, navigate];
}

export function templateFor(path: string): string {
  if (/^\/orders\/[^/]+$/.test(path)) return "/orders/[id]";
  return path;
}

export function useRoute(path: string): void {
  useRouteTemplate(templateFor(path));
}

export function Link(props: { to: string; navigate: (to: string) => void; children: ReactNode }) {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    props.navigate(props.to);
  };
  return (
    <a href={props.to} onClick={onClick}>
      {props.children}
    </a>
  );
}
