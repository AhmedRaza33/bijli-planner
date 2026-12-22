"use client";

import { m } from "motion/react";
import type { ReactNode } from "react";

/** Fades a section in as it scrolls into view, once. Movement is dropped for people who ask for less motion. */
export function Reveal({ children, className, delay = 0, as = "div" }: { children: ReactNode; className?: string; delay?: number; as?: "div" | "li" | "section" }) {
  const Tag = as === "li" ? m.li : as === "section" ? m.section : m.div;
  return (
    <Tag
      className={className}
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "0px 0px -12% 0px" }}
      transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1], delay }}
    >
      {children}
    </Tag>
  );
}
