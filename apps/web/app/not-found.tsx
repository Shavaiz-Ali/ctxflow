import Link from "next/link";
import { DocumentationFrame } from "../components/navigation";

export default function NotFound() {
  return (
    <DocumentationFrame>
      <main id="main" tabIndex={-1} className="main route-message">
        <h1>Page not found</h1>
        <p>The page may have moved or the address may be incorrect.</p>
        <Link href="/docs">Go to the documentation</Link>
      </main>
    </DocumentationFrame>
  );
}
