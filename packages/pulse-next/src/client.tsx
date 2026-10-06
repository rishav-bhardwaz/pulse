"use client";
import { useRouteTemplate } from "@rishav-bhardwaz/pulse-react";
import { useParams, usePathname } from "next/navigation.js";
import { templateFromParams } from "./route.js";

/** Render once in the root layout: reports App Router navigations as route templates. */
export function PulseNextRoute(): null {
  const pathname = usePathname();
  const params = useParams();
  useRouteTemplate(pathname ? templateFromParams(pathname, params) : null);
  return null;
}
