// Prints Engine 4's validated settings. Needs no database and no network.
import { loadPubConfig, PubConfigError, pubConfigVersions } from "../src/lib/config/engine-4";

try {
  const c = loadPubConfig();
  console.log("Engine 4 config OK", pubConfigVersions(c));
  console.log("site:", c.site.baseUrl, "| blog path:", c.presentation.blogPath);
  console.log("images: max", Math.round(c.limits.images.maxBytes / 1048576), "MB, min", `${c.limits.images.minWidth}x${c.limits.images.minHeight}`, "| schedule:", c.limits.schedule);
  console.log("author links:", c.presentation.authorLinks.map((l) => l.label).join(", "));
  console.log("author sameAs:", c.presentation.author.sameAs.length, "| X handles:", c.presentation.twitter.site ?? "none");
} catch (e) {
  if (e instanceof PubConfigError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}
