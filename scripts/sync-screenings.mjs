import { readFile, writeFile } from "node:fs/promises";
import { applyTheatricalStatus, fetchScreeningSnapshot, summarizeCatalog } from "../lib/theatrical-status.js";

// Refresh screening eligibility without pretending that ratings were refreshed.
const dataPath = new URL("../data/movies.json", import.meta.url);
const statusPath = new URL("../data/source-status.json", import.meta.url);
const dataset = JSON.parse(await readFile(dataPath, "utf8"));
const status = JSON.parse(await readFile(statusPath, "utf8"));
dataset.screeningSource = await fetchScreeningSnapshot(dataset.screeningSource);
dataset.movies = applyTheatricalStatus(dataset.movies, dataset.screeningSource);
dataset.catalogStatus = summarizeCatalog(dataset.movies);
status.screeningSource = { ...dataset.screeningSource, entries: undefined };
status.catalog = dataset.catalogStatus;
await writeFile(dataPath, `${JSON.stringify(dataset, null, 2)}\n`, "utf8");
await writeFile(statusPath, `${JSON.stringify(status, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ screeningSource: status.screeningSource, catalog: status.catalog }, null, 2));
