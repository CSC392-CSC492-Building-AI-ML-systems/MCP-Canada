import Link from "next/link";

export function BrandLink({ className }: { className: string }) {
  return <Link href="/" className={className} aria-label="Neighbourhood Explorer home">
    NEIGHBOURHOOD / EXPLORER
  </Link>;
}
