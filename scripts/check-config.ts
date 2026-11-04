// Validates every Engine 1 config file and warns about starter/empty content.
import { configVersions, loadEngine1Config } from "../src/lib/config/engine-1";

const cfg = loadEngine1Config();
console.log("Config valid. Versions:", configVersions(cfg));

const warn = (m: string) => console.log(`WARN  ${m}`);
if (cfg.seeds.seeds.length < 10)
  warn(`seeds: ${cfg.seeds.seeds.length} (file 03 asks for 10 to 25 real seeds)`);
if (cfg.feeds.sources.length === 0) warn("feeds: empty (no trending/regulatory sources yet)");
if (cfg.competitors.competitors.length === 0)
  warn("competitors: empty (no competitor sitemaps yet)");
if (cfg.exclusions.blockedTopics.length === 0) warn("exclusions.blockedTopics: empty");
