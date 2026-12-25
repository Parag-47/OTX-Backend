import { createClient } from "@libsql/client";

let clientInstance = null;
let schemaReadyPromise = null;

/**
 * Normalizes a Date or YYYY-MM-DD string to UTC midnight epoch milliseconds.
 * Returns null if invalid.
 */
export function toUtcDayStartMs(dateInput = new Date()) {
  if (typeof dateInput === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    const [y, m, d] = dateInput.trim().split("-").map(Number);
    const utc = new Date(Date.UTC(y, m - 1, d));
    if (
      utc.getUTCFullYear() !== y ||
      utc.getUTCMonth() !== m - 1 ||
      utc.getUTCDate() !== d
    ) {
      return null;
    }
    return utc.getTime();
  }

  const parsed = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return Date.UTC(
    parsed.getUTCFullYear(),
    parsed.getUTCMonth(),
    parsed.getUTCDate()
  );
}

export function isTursoConfigured() {
  return Boolean(
    process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN
  );
}

function getTursoClient() {
  if (!isTursoConfigured()) {
    return null;
  }
  if (!clientInstance) {
    clientInstance = createClient({
      url: process.env.TURSO_DATABASE_URL.trim(),
      authToken: process.env.TURSO_AUTH_TOKEN.trim(),
    });
  }
  return clientInstance;
}

/**
 * Ensures the stock_price_history table and lookup index exist in Turso.
 * Safe to call repeatedly; caches initialization per process.
 */
export async function initTursoChartSchema() {
  const client = getTursoClient();
  if (!client) {
    return false;
  }

  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await client.execute(`
        CREATE TABLE IF NOT EXISTS stock_price_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          stock_id TEXT NOT NULL,
          recorded_at INTEGER NOT NULL,
          price_paise INTEGER NOT NULL,
          source TEXT NOT NULL DEFAULT 'admin_update',
          created_at INTEGER NOT NULL,
          UNIQUE(stock_id, recorded_at)
        );
      `);
      await client.execute(`
        CREATE INDEX IF NOT EXISTS idx_stock_price_history_lookup
          ON stock_price_history (stock_id, recorded_at);
      `);
      console.log("Turso Chart DB connected & schema ready.");
      return true;
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }

  return schemaReadyPromise;
}

async function ensureReadyClient() {
  const client = getTursoClient();
  if (!client) return null;
  await initTursoChartSchema();
  return client;
}

/**
 * Downsamples large time-series arrays while preserving first and last points.
 */
export function downsampleChartPoints(points, maxPoints = 160) {
  if (!Array.isArray(points) || points.length <= maxPoints) {
    return points;
  }

  const sampled = [points[0]];
  const innerCount = points.length - 2;
  const targetInner = Math.max(1, maxPoints - 2);
  const step = innerCount / targetInner;

  for (let i = 0; i < targetInner; i++) {
    const idx = Math.min(points.length - 2, Math.floor(1 + i * step));
    sampled.push(points[idx]);
  }
  sampled.push(points[points.length - 1]);
  return sampled;
}

/**
 * Inserts or updates a single price point (paise) in Turso.
 */
export async function recordTursoPricePoint({
  stockId,
  pricePaise,
  recordedAtMs = Date.now(),
  source = "admin_update",
}) {
  const client = await ensureReadyClient();
  if (!client || !stockId || !Number.isInteger(pricePaise) || pricePaise < 0) {
    return null;
  }

  const ts = Number(recordedAtMs);
  if (!Number.isFinite(ts) || ts <= 0) {
    return null;
  }

  await client.execute({
    sql: `
      INSERT INTO stock_price_history (stock_id, recorded_at, price_paise, source, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(stock_id, recorded_at)
      DO UPDATE SET
        price_paise = excluded.price_paise,
        source = excluded.source
    `,
    args: [String(stockId), ts, pricePaise, String(source), Date.now()],
  });

  return { stockId: String(stockId), recordedAt: ts, pricePaise, source };
}

/**
 * Preserves previousPrice before today if no earlier Turso point exists,
 * then appends currentPrice with exact timestamp so same-day 149 -> 156 never overwrites 149.
 */
export async function syncTursoPriceOnStockUpdate({
  stockId,
  previousPrice,
  currentPrice,
  previousUpdatedAt,
}) {
  const client = await ensureReadyClient();
  if (!client) return null;

  const nowMs = Date.now();
  const todayUtcMs = toUtcDayStartMs(new Date(nowMs));
  const sid = String(stockId);

  const preToday = await client.execute({
    sql: `SELECT 1 FROM stock_price_history WHERE stock_id = ? AND recorded_at < ? LIMIT 1`,
    args: [sid, todayUtcMs],
  });

  if (
    preToday.rows.length === 0 &&
    Number.isInteger(previousPrice) &&
    previousPrice > 0 &&
    previousPrice !== currentPrice
  ) {
    let prevDayMs = toUtcDayStartMs(previousUpdatedAt || nowMs);
    if (!prevDayMs || prevDayMs >= todayUtcMs) {
      prevDayMs = todayUtcMs - 24 * 60 * 60 * 1000;
    }
    await recordTursoPricePoint({
      stockId: sid,
      pricePaise: previousPrice,
      recordedAtMs: prevDayMs,
      source: "migration",
    });
  }

  return recordTursoPricePoint({
    stockId: sid,
    pricePaise: currentPrice,
    recordedAtMs: nowMs,
    source: "admin_update",
  });
}

/**
 * Bulk upserts historical weekly/daily points (date: YYYY-MM-DD, price: integer paise) in 1 batch round-trip.
 */
export async function upsertTursoBulkHistory(stockId, entries, source = "weekly_import") {
  const client = await ensureReadyClient();
  if (!client) {
    throw new Error("Turso database is not configured");
  }

  const todayUtcMs = toUtcDayStartMs(new Date());
  const sid = String(stockId);
  const nowMs = Date.now();
  const statements = [];

  for (const item of entries) {
    const dayMs = toUtcDayStartMs(item.date);
    if (dayMs == null) {
      throw new Error(`Invalid calendar date: ${item.date}`);
    }
    if (dayMs > todayUtcMs) {
      throw new Error(`Future date is not allowed: ${item.date}`);
    }
    statements.push({
      sql: `
        INSERT INTO stock_price_history (stock_id, recorded_at, price_paise, source, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(stock_id, recorded_at)
        DO UPDATE SET
          price_paise = excluded.price_paise,
          source = excluded.source
      `,
      args: [sid, dayMs, item.price, String(item.source || source), nowMs],
    });
  }

  if (statements.length > 0) {
    await client.batch(statements, "write");
  }

  return statements.length;
}

/**
 * Lists recorded price history points for Admin management (newest first).
 */
export async function listTursoHistoryForAdmin(stockId, limit = 1000) {
  const client = await ensureReadyClient();
  if (!client) return [];

  const res = await client.execute({
    sql: `
      SELECT id, stock_id, recorded_at, price_paise, source
      FROM stock_price_history
      WHERE stock_id = ?
      ORDER BY recorded_at DESC
      LIMIT ?
    `,
    args: [String(stockId), limit],
  });

  return res.rows.map((r) => ({
    _id: String(r.id),
    id: Number(r.id),
    stockId: String(r.stock_id),
    date: new Date(Number(r.recorded_at)).toISOString(),
    price: Number(r.price_paise),
    source: String(r.source || "admin_update"),
  }));
}

/**
 * Deletes a single price history point by row id + stockId.
 */
export async function deleteTursoHistoryPoint(stockId, pointId) {
  const client = await ensureReadyClient();
  if (!client) {
    throw new Error("Turso database is not configured");
  }

  const numericId = Number(pointId);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    return false;
  }

  const res = await client.execute({
    sql: `DELETE FROM stock_price_history WHERE id = ? AND stock_id = ?`,
    args: [numericId, String(stockId)],
  });

  return (res.rowsAffected || 0) > 0;
}

const RANGE_DAYS = {
  "1W": 7,
  "1M": 30,
  "6M": 180,
  "1Y": 365,
  "3Y": 1095,
  "ALL": null,
};

/**
 * Builds Groww/Zerodha-ready time-series chart payload from Turso + Stock fallback.
 */
export async function getTursoChartSeries({ stock, range = "1M" }) {
  const normalizedRange = Object.prototype.hasOwnProperty.call(RANGE_DAYS, range)
    ? range
    : "1M";
  const days = RANGE_DAYS[normalizedRange];
  const nowMs = Date.now();
  const todayUtcMs = toUtcDayStartMs(new Date(nowMs));
  const fromMs = days != null ? todayUtcMs - days * 24 * 60 * 60 * 1000 : null;
  const sid = String(stock._id);

  let rows = [];
  try {
    const client = await ensureReadyClient();

    if (client) {
      const queryRes = fromMs != null
        ? await client.execute({
            sql: `
              SELECT recorded_at, price_paise
              FROM stock_price_history
              WHERE stock_id = ? AND recorded_at >= ?
              ORDER BY recorded_at ASC
            `,
            args: [sid, fromMs],
          })
        : await client.execute({
            sql: `
              SELECT recorded_at, price_paise
              FROM stock_price_history
              WHERE stock_id = ?
              ORDER BY recorded_at ASC
            `,
            args: [sid],
          });

      rows = queryRes.rows.map((r) => ({
        ts: Number(r.recorded_at),
        price: Number(r.price_paise),
      }));

      // Anchor with the latest point just before the window if fewer than 2 rows inside window
      if (fromMs != null && rows.length < 2) {
        const anchorRes = await client.execute({
          sql: `
            SELECT recorded_at, price_paise
            FROM stock_price_history
            WHERE stock_id = ? AND recorded_at < ?
            ORDER BY recorded_at DESC
            LIMIT 1
          `,
          args: [sid, fromMs],
        });
        if (anchorRes.rows.length > 0) {
          const a = anchorRes.rows[0];
          rows.unshift({
            ts: Number(a.recorded_at),
            price: Number(a.price_paise),
          });
        }
      }
    }
  } catch (err) {
    console.warn(
      `[TursoChart] Falling back to legacy history for stock ${sid}:`,
      err?.message || err
    );
    rows = [];
  }

  // Merge any legacy Stock.priceHistory points whose day is not already in Turso
  if (Array.isArray(stock.priceHistory) && stock.priceHistory.length > 0) {
    const existingDays = new Set(
      rows.map((r) => toUtcDayStartMs(new Date(r.ts))).filter((t) => t != null)
    );
    const legacySorted = [...stock.priceHistory]
      .filter((p) => p && p.date && p.price != null)
      .map((p) => ({ ts: new Date(p.date).getTime(), price: Number(p.price) }))
      .filter((p) => Number.isFinite(p.ts) && Number.isFinite(p.price))
      .sort((a, b) => a.ts - b.ts);

    const legacyInWindow =
      fromMs != null ? legacySorted.filter((p) => p.ts >= fromMs) : legacySorted;

    const isUnrepresentedLegacyDay = (p) => {
      const dayMs = toUtcDayStartMs(new Date(p.ts));
      return dayMs != null && !existingDays.has(dayMs);
    };

    const mergedLegacy = legacyInWindow.filter(isUnrepresentedLegacyDay);

    if (fromMs != null && rows.length + mergedLegacy.length < 2) {
      const legacyAnchor = [...legacySorted].reverse().find((p) => p.ts < fromMs);
      if (legacyAnchor && isUnrepresentedLegacyDay(legacyAnchor)) {
        mergedLegacy.unshift(legacyAnchor);
      }
    }

    if (mergedLegacy.length > 0) {
      rows = [...mergedLegacy, ...rows].sort((a, b) => a.ts - b.ts);
    }
  }

  let isBaselineComparison = false;
  if (rows.length === 0) {
    if (
      typeof stock.previousPrice === "number" &&
      stock.previousPrice > 0 &&
      stock.previousPrice !== stock.currentPrice
    ) {
      const updatedUtcMs = toUtcDayStartMs(stock.updatedAt || new Date(nowMs)) || todayUtcMs;
      const prevUtcMs = updatedUtcMs - 24 * 60 * 60 * 1000;
      rows = [
        { ts: prevUtcMs, price: stock.previousPrice },
        { ts: updatedUtcMs, price: stock.currentPrice },
      ];
      isBaselineComparison = true;
    } else if (typeof stock.currentPrice === "number" && stock.currentPrice > 0) {
      const originMs =
        toUtcDayStartMs(stock.updatedAt || stock.createdAt || new Date(nowMs)) || todayUtcMs;
      rows =
        originMs < todayUtcMs
          ? [
              { ts: originMs, price: stock.currentPrice },
              { ts: todayUtcMs, price: stock.currentPrice },
            ]
          : [{ ts: todayUtcMs, price: stock.currentPrice }];
    }
  } else {
    if (
      rows.length === 1 &&
      typeof stock.previousPrice === "number" &&
      stock.previousPrice > 0 &&
      stock.previousPrice !== stock.currentPrice &&
      rows[0].price === stock.currentPrice
    ) {
      const firstDayMs = toUtcDayStartMs(new Date(rows[0].ts)) || todayUtcMs;
      rows.unshift({
        ts: Math.min(rows[0].ts, firstDayMs) - 24 * 60 * 60 * 1000,
        price: stock.previousPrice,
      });
      isBaselineComparison = true;
    }

    // Carry forward live currentPrice up to today without overwriting earlier intraday updates
    const lastRow = rows[rows.length - 1];
    const lastDayMs = toUtcDayStartMs(new Date(lastRow.ts));
    if (lastDayMs === todayUtcMs) {
      if (lastRow.price !== stock.currentPrice) {
        rows.push({
          ts: Math.max(nowMs, lastRow.ts + 1000),
          price: stock.currentPrice,
        });
      }
    } else if (!lastDayMs || lastDayMs < todayUtcMs) {
      rows.push({ ts: todayUtcMs, price: stock.currentPrice });
    }
  }

  const totalPoints = rows.length;
  const sampled = downsampleChartPoints(rows, 160);

  const baselinePrice =
    sampled.length >= 2
      ? sampled[0].price
      : stock.previousPrice && stock.previousPrice > 0
        ? stock.previousPrice
        : stock.currentPrice;
  const priceChange = stock.currentPrice - baselinePrice;
  const priceChangePercentage =
    baselinePrice > 0
      ? parseFloat(((priceChange / baselinePrice) * 100).toFixed(2))
      : 0;

  return {
    stockId: stock._id,
    name: stock.name,
    range: normalizedRange,
    currentPrice: stock.currentPrice,
    previousPrice: stock.previousPrice,
    baselinePrice,
    priceChange,
    priceChangePercentage,
    isBaselineComparison,
    totalPoints,
    points: sampled.map((p) => ({
      date: new Date(p.ts).toISOString(),
      price: p.price,
    })),
  };
}
