import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { useRemote, type Remote } from "../hooks/useRemote";
import { useI18n, useT } from "../i18n";
import { api } from "../lib/api";
import { paths } from "../lib/routes";
import { useLastfm } from "../lib/genres";
import type { AnyGenre, Genre } from "../lib/types";

/** "Électronique " -> "electronique": typed and listed names compared without case and accents. */
const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[-_&]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * One search on top for the genres and the moods, then the genres (YouTube Music's and, with a Last.fm key,
 * Last.fm's, each once; a genre opens one page with both sources), then the moods. Typing narrows both lists;
 * with Last.fm, any genre can be opened by name ("trip hop", "zeuhl"), even one not listed.
 */
export function GenrePanel({ id }: { id: string }) {
  const lang = useI18n((s) => s.lang);
  const t = useT();
  const lastfm = useLastfm();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  // Both come from YouTube Music in the app language, so each language has its own lists.
  const moods = useRemote<Genre[]>(`moods:${lang}`, () => api.moods());
  const all = useRemote<AnyGenre[]>(`genres-all:${lang}:${lastfm}`, () => api.allGenres());
  const q = plain(typed);
  const keep = <T extends { name: string }>(list: T[]) => (q ? list.filter((g) => plain(g.name).includes(q)) : list);
  const genres = all.status === "ok" ? keep(all.data) : [];
  const moodList = moods.status === "ok" ? keep(moods.data) : [];
  const exact = genres.find((g) => plain(g.name) === q) ?? null;
  const open = (g: AnyGenre) =>
    navigate(g.id ? paths.genre(g.id) : paths.tag(g.tag ?? g.name), { state: { name: g.name } });

  return (
    <div id={id} className="flex flex-col gap-4 rounded-[16px] bg-surface-2 p-3 ring-1 ring-line">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!q) return;
          // The genre with that name; else, with Last.fm, the genre as typed; else the one match there is.
          if (exact) open(exact);
          else if (lastfm) navigate(paths.tag(typed.trim().toLowerCase()));
          else if (genres.length + moodList.length === 1) {
            if (genres[0]) open(genres[0]);
            else navigate(paths.genre(moodList[0]!.id), { state: { name: moodList[0]!.name } });
          }
        }}
        role="search"
      >
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          maxLength={60}
          placeholder={lastfm ? t.genres.findAny : t.genres.findListed}
          aria-label={lastfm ? t.genres.findAny : t.genres.findListed}
          className="h-10 w-full rounded-full bg-surface-1 px-4 text-sm ring-1 ring-line outline-none placeholder:text-fg-3 focus:ring-accent"
        />
      </form>
      {lastfm && q && !exact && (
        <Link
          to={paths.tag(typed.trim().toLowerCase())}
          className="-mt-1 self-start rounded-full bg-accent-soft px-4 text-sm leading-9 font-medium text-accent-text hover:opacity-90"
        >
          {t.genres.openTyped(typed.trim())}
        </Link>
      )}
      <Section label={t.search.exploreGenres} status={all} count={genres.length} filtering={!!q}>
        {genres.map((g) => (
          <li key={`${g.id}|${g.tag}`}>
            <Link
              to={g.id ? paths.genre(g.id) : paths.tag(g.tag ?? g.name)}
              state={{ name: g.name }}
              className="block h-9 rounded-full bg-surface-3 px-4 text-sm leading-9 transition-colors hover:bg-surface-4"
            >
              {g.name}
            </Link>
          </li>
        ))}
      </Section>
      <Section label={t.search.exploreMoods} status={moods} count={moodList.length} filtering={!!q}>
        {moodList.map((g) => (
          <li key={g.id}>
            <Link
              to={paths.genre(g.id)}
              state={{ name: g.name }}
              className="block h-9 rounded-full bg-surface-3 px-4 text-sm leading-9 transition-colors hover:bg-surface-4"
            >
              {g.name}
            </Link>
          </li>
        ))}
      </Section>
    </div>
  );
}

/** A list of chips: loading, the error with Retry, or the chips. Typing that matches nothing hides it. */
function Section({
  label,
  status,
  count,
  filtering,
  children,
}: {
  label: string;
  status: Remote<unknown> & { retry: () => void };
  count: number;
  filtering: boolean;
  children: ReactNode;
}) {
  const t = useT();
  if (filtering && status.status === "ok" && !count) return null;
  return (
    <div>
      <p className="mb-2.5 px-1 text-xs font-medium text-fg-2">{label}</p>
      {status.status === "loading" && (
        <div aria-label={t.common.loading} className="flex flex-wrap gap-2">
          {Array.from({ length: 10 }, (_, i) => (
            <span key={i} className="skeleton h-9 rounded-full" style={{ width: `${64 + ((i * 23) % 56)}px` }} />
          ))}
        </div>
      )}
      {status.status === "error" && (
        <p className="px-1 text-sm text-fg-2">
          {status.message}{" "}
          <button type="button" onClick={status.retry} className="font-medium text-fg underline-offset-2 hover:underline">
            {t.common.retry}
          </button>
        </p>
      )}
      {status.status === "ok" && <ul className="flex flex-wrap gap-2">{children}</ul>}
    </div>
  );
}
