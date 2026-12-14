"use client";

import Link from "next/link";

export default function DocsError({ reset }: { reset: () => void }) {
  return (
    <main id="main" tabIndex={-1} className="main route-message">
      <h1>Could not load this page</h1>
      <p>Try loading it again or return to the documentation.</p>
      <button type="button" onClick={reset}>
        Try again
      </button>
      <Link href="/docs">Go to the documentation</Link>
    </main>
  );
}
