import { requireThat } from "../../../io.ts";

const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// The release uses YYYY/MM/DD (ddd) HH:mm. Do not let Date.parse normalize
// invalid civil days or replace unknown minutes with a convenient timestamp.
export function longMemTime(raw: string) {
  const fields =
    typeof raw === "string" &&
    /^(\d{4})([-/])(\d\d)\2(\d\d)(?: \(([A-Za-z]{3})\))?(?:[ T](\d\d)(?::(\d\d)(?::(\d\d)(?:\.(\d{1,3}))?)?)?)?(Z|[+-]\d\d:\d\d)?$/.exec(
      raw,
    );
  const invalid = "PUBLIC_DATE_INVALID";
  requireThat(fields, invalid);
  const [, year, , month, day, weekday, hour, minute, second, fraction, zone] =
    fields;
  const civil = new Date(
    `${year}-${month}-${day}T${hour ?? "00"}:${minute ?? "00"}:${second ?? "00"}.${(fraction ?? "").padEnd(3, "0")}Z`,
  );
  requireThat(
    Number.isFinite(civil.getTime()) &&
      civil.getUTCDate() === +day &&
      (!weekday || dayNames[civil.getUTCDay()] === weekday),
    invalid,
  );
  let offset = 0;
  if (zone && zone !== "Z") {
    const h = Number(zone.slice(1, 3)),
      m = Number(zone.slice(4));
    requireThat(
      m < 60 && (h < 14 || (h === 14 && m === 0)) && zone !== "-00:00",
      invalid,
    );
    offset = (zone[0] === "+" ? 1 : -1) * (h * 60 + m);
  }
  const start = civil.getTime() - offset * 60000;
  const precision = fraction
    ? "fraction"
    : second
      ? "second"
      : minute
        ? "minute"
        : hour
          ? "hour"
          : "day";
  const width = {
    fraction: 1,
    second: 1,
    minute: 60000,
    hour: 3600000,
    day: 86400000,
  }[precision];
  return {
    raw,
    precision,
    offsetMinutes: offset,
    earliest: new Date(start).toISOString(),
    latest: new Date(start + width - 1).toISOString(),
  };
}

function observedTime(raw: string) {
  try {
    return longMemTime(raw);
  } catch {
    return {
      raw,
      precision: "invalid",
      earliest: null,
      latest: null,
      offsetMinutes: null,
    };
  }
}
export function longMemCutoff(questionDate: string, dates: string[]) {
  const question = observedTime(questionDate);
  const sessions = dates.map((raw, index) => {
    const time = observedTime(raw);
    const reason =
      !time.earliest || !question.earliest
        ? "PUBLIC_DATE_INVALID"
        : Date.parse(time.latest) <= Date.parse(question.earliest)
          ? null
          : Date.parse(time.earliest) > Date.parse(question.latest)
            ? "PUBLIC_FUTURE_SESSION"
            : "PUBLIC_TIME_AMBIGUOUS";
    return { index, time, reason };
  });
  const blocked = sessions.filter((s) => s.reason !== null);
  return {
    question,
    sessions,
    reason: !question.earliest
      ? "PUBLIC_DATE_INVALID"
      : (blocked[0]?.reason ?? null),
  };
}
