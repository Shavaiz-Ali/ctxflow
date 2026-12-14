const { DOCS_SITE_URL, VERCEL_ENV, VERCEL_PROJECT_PRODUCTION_URL } =
  process.env;

// Preview deployments use the production canonical host when Vercel supplies it.
const productionUrl =
  DOCS_SITE_URL ||
  (VERCEL_PROJECT_PRODUCTION_URL && `https://${VERCEL_PROJECT_PRODUCTION_URL}`);

export const origin = new URL(productionUrl || "http://localhost:3000");

if (
  productionUrl &&
  (origin.protocol !== "https:" || origin.href !== `${origin.origin}/`)
) {
  throw new Error("DOCS_SITE_URL must be a bare HTTPS origin.");
}

export const allowIndexing =
  Boolean(productionUrl) &&
  VERCEL_ENV !== "preview" &&
  VERCEL_ENV !== "development";
