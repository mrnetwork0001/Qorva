import Image from "next/image";
import React from "react";
import { cx } from "./ui";

/**
 * A page heading with a decorative image behind its right side. The image fades out toward the
 * text so headings stay crisp; on phones it drops to a faint layer behind everything.
 */
export function HeroBand({
  src,
  children,
  className,
  imageClassName,
}: {
  src: string;
  children: React.ReactNode;
  className?: string;
  imageClassName?: string;
}) {
  return (
    <div className={cx("relative isolate", className)}>
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-10 -top-14 right-[-1.5rem] -z-10 w-[calc(100%+3rem)] opacity-40 [mask-image:radial-gradient(ellipse_70%_75%_at_68%_52%,#000_40%,transparent_100%)] min-[901px]:w-[72%] min-[901px]:opacity-95"
      >
        <Image src={src} alt="" fill priority sizes="(max-width: 900px) 100vw, 900px" className={cx("q-drift object-cover object-right", imageClassName)} />
        <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-paper to-transparent" />
      </div>
      {children}
    </div>
  );
}
