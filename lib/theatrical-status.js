export const SCREENING_URL = "https://zgdypf.zgdypw.cn/box";
// A product rule, not an official industry classification. Unit: percent.
export const MIN_REGULAR_SESSION_SHARE = 0.1;
const MAX_SNAPSHOT_AGE_MS = 48 * 60 * 60 * 1000;

function titleKey(title = "") {
  return String(title).normalize("NFKC").toLowerCase()
    .replace(/[\s·•:：!！?？,，.。'‘’"“”()（）\[\]【】_—-]/g, "");
}

function isSpecial(movie) {
  return /影展|电影节|电影周|影片展|演唱会|特别(?:放映|纪念)/.test(movie.title)
    || movie.genres?.includes("影展");
}

export function parseScreeningPage(html, now = new Date()) {
  const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .find((match) => /^\s*window\.__INITIAL_STATE__\s*=/.test(match[1]))?.[1];
  if (!script) throw new Error("National screening data is missing");
  // Parse data only; never evaluate remote JavaScript.
  const payload = script.replace(/^\s*window\.__INITIAL_STATE__\s*=\s*/, "").replace(/;\s*$/, "");
  const state = JSON.parse(payload);
  const updatedAt = new Date(state.boxData?.updateTimestamp).toISOString();
  if (!isFreshSnapshot({ updatedAt }, now)) throw new Error("National screening data is stale");
  const rows = state.boxData?.list;
  if (!Array.isArray(rows) || !rows.length) throw new Error("National screening list is empty");
  const entries = rows.map((row) => {
    if (!row.code || !row.name) throw new Error("Invalid national screening entry");
    const shareText = String(row.sessionRateDesc ?? "");
    if (shareText && !/^\d+(?:\.\d+)?%$/.test(shareText)) throw new Error("Invalid session share");
    return {
      id: String(row.code), title: row.name,
      releaseDays: Number.isFinite(row.releaseDays) ? row.releaseDays : null,
      isPreview: /点映|预售/.test(row.releaseDesc ?? "") || row.releaseDays < 0,
      sessionSharePercent: shareText ? Number.parseFloat(shareText) : null,
    };
  });
  if (!entries.some((entry) => entry.sessionSharePercent > 0)) throw new Error("National screening shares are empty");
  return {
    url: SCREENING_URL, status: "live", checkedAt: now.toISOString(), updatedAt,
    date: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date(updatedAt)),
    minimumSessionSharePercent: MIN_REGULAR_SESSION_SHARE, entries,
  };
}

function isFreshSnapshot(snapshot, now) {
  const age = now.getTime() - Date.parse(snapshot?.updatedAt);
  return Number.isFinite(age) && age >= -5 * 60 * 1000 && age <= MAX_SNAPSHOT_AGE_MS;
}

export async function fetchScreeningSnapshot(previous, now = new Date(), fetcher = fetch) {
  try {
    const response = await fetcher(SCREENING_URL, {
      headers: { Accept: "text/html", "User-Agent": "MovieRatingSnapshot/1.0 (+https://github.com/gnailegoac/movie-rating)" },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`National screenings HTTP ${response.status}`);
    return parseScreeningPage(await response.text(), now);
  } catch (error) {
    const reason = String(error.message).slice(0, 160);
    if (isFreshSnapshot(previous, now) && previous?.entries?.length) {
      return { ...previous, status: "cached", lastAttemptAt: now.toISOString(), reason };
    }
    return { url: SCREENING_URL, status: "unavailable", checkedAt: now.toISOString(),
      minimumSessionSharePercent: MIN_REGULAR_SESSION_SHARE, entries: [], reason };
  }
}

export function applyTheatricalStatus(movies, snapshot) {
  return movies.map((movie) => {
    const entries = snapshot?.entries ?? [];
    const id = movie.platformIds?.boxOffice;
    const matches = id ? entries.filter((entry) => entry.id === id)
      : entries.filter((entry) => titleKey(entry.title) === titleKey(movie.title));
    const match = matches.length === 1 ? matches[0] : null;
    const special = isSpecial(movie);
    const regular = match && !special && !match.isPreview && match.releaseDays !== null
      && match.releaseDays >= 0 && match.sessionSharePercent >= MIN_REGULAR_SESSION_SHARE;
    const wasListed = ["current", "limited"].includes(movie.catalogStatus);
    return {
      ...movie,
      platformIds: { ...movie.platformIds, ...(match ? { boxOffice: match.id } : {}) },
      catalogStatus: regular ? "current" : match || wasListed ? "limited" : "archived",
      screening: {
        date: snapshot.date ?? null, sourceUrl: SCREENING_URL,
        sessionSharePercent: match?.sessionSharePercent ?? null,
        reason: regular ? "regular" : special ? "special-event" : match?.isPreview ? "preview"
          : match ? "limited-share" : "no-regular-evidence",
      },
    };
  });
}

export function summarizeCatalog(movies) {
  return {
    current: movies.filter((movie) => movie.catalogStatus === "current").length,
    limited: movies.filter((movie) => movie.catalogStatus === "limited").length,
    archived: movies.filter((movie) => movie.catalogStatus === "archived").length,
    autoDiscovered: movies.filter((movie) => movie.autoDiscovered).length,
    total: movies.length,
  };
}
