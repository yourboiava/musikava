import { CaretDownIcon, GlobeHemisphereWestIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { reloadRemote } from "../hooks/useRemote";
import { useT, useI18n } from "../i18n";
import { api } from "../lib/api";
import type { RegionInfo } from "../lib/apiTypes";
import { toast } from "../stores/ui";

/** The countries YouTube Music serves (its own list of locations). */
const REGIONS = (
  "AE AR AT AU AZ BA BD BE BG BH BO BR BY CA CH CL CO CR CY CZ DE DK DO DZ EC EE EG ES FI FR GB GE GH GR GT HK HN HR HU " +
  "ID IE IL IN IQ IS IT JM JO JP KE KH KR KW KZ LA LB LI LK LT LU LV LY MA ME MK MT MX MY NG NI NL NO NP NZ OM PA PE PG " +
  "PH PK PL PR PT PY QA RO RS RU SA SE SG SI SK SN SV TH TN TR TW TZ UA UG US UY VE VN YE ZA ZW"
).split(" ");

/**
 * The country of YouTube Music's content (charts, Home, search): the server's for everyone on it, the device's on its
 * own. Changed by whoever manages it (the caller shows it only to them).
 */
export function RegionSection() {
  const t = useT();
  const lang = useI18n((s) => s.lang);
  const [info, setInfo] = useState<RegionInfo | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api.region().then(setInfo, () => {});
  }, []);
  const names = useMemo(() => {
    let of: (code: string) => string = (code) => code;
    try {
      const display = new Intl.DisplayNames([lang], { type: "region" });
      of = (code) => display.of(code) ?? code;
    } catch {
      /* codes only */
    }
    const list = REGIONS.map((code) => [code, of(code)] as const);
    // The one in use stays choosable even if YouTube's list above lacks it.
    if (info && !REGIONS.includes(info.region)) list.push([info.region, of(info.region)]);
    return list.sort((a, b) => a[1].localeCompare(b[1], lang));
  }, [lang, info]);
  if (!info) return null;

  const change = async (value: string) => {
    setBusy(true);
    try {
      setInfo(await api.setRegion(value || null));
      reloadRemote();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <GlobeHemisphereWestIcon size={14} /> {t.settings.region}
      </h3>
      <div className="relative">
        <select
          aria-label={t.settings.region}
          value={info.chosen ? info.region : ""}
          disabled={busy}
          onChange={(e) => void change(e.target.value)}
          className="h-11 w-full appearance-none rounded-full bg-surface-1 pr-11 pl-4 text-sm text-fg ring-1 ring-line outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
        >
          {/* Automatic names its country only while in use: chosen, the default one isn't known here. */}
          <option value="">
            {info.chosen
              ? t.settings.regionAuto
              : `${t.settings.regionAuto} (${names.find(([c]) => c === info.region)?.[1] ?? info.region})`}
          </option>
          {names.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
        {/* Own caret: the native one sits against the rounded edge. */}
        <CaretDownIcon
          size={16}
          className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-fg-3"
        />
      </div>
      <p className="text-xs text-fg-3">{t.settings.regionBody}</p>
    </section>
  );
}
