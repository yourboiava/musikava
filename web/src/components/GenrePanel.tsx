import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useRemote, type Remote } from "../hooks/useRemote";
import { useI18n, useT } from "../i18n";
import { api } from "../lib/api";
import { paths } from "../lib/routes";
import { useLastfm } from "../lib/genres";
import type { AnyGenre, Genre } from "../lib/types";

/** A chip row for a genre or mood list; both open the same way (`GENRE_ID`-shaped params on the same page). */
function ChipRow({ label, list }: { label: string; list: Remote<Genre[]> & { retry: () => void } }) {
  const t = useT();
  return (
    <div>
      <p className="mb-2.5 px-1 text-xs font-medium text-fg-2">{label}</p>
      {list.status === "loading" && (
        <div aria-label={t.common.loading} className="flex flex-wrap gap-2">
          {Array.from({ length: 10 }, (_, i) => (
            <span key={i} className="skeleton h-9 rounded-full" style={{ width: `${64 + ((i * 23) % 56)}px` }} />
          ))}
        </div>
      )}
      {list.status === "error" && (
        <p className="px-1 text-sm text-fg-2">
          {list.message}{" "}
          <button type="button" onClick={list.retry} className="font-medium text-fg underline-offset-2 hover:underline">
            {t.common.retry}
          </button>
        </p>
      )}
      {list.status === "ok" && (
        <ul className="flex flex-wrap gap-2">
          {list.data.map((g) => (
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
        </ul>
      )}
    </div>
  );
}

/**
 * Moods, and the genres: YouTube Music's and (with a Last.fm key) Last.fm's as one list, each once. A genre opens
 * one page with both sources; any genre can also be typed.
 */
export function GenrePanel({ id }: { id: string }) {
  const lang = useI18n((s) => s.lang);
  const t = useT();
  const lastfm = useLastfm();
  // Both come from YouTube Music in the app language, so each language has its own lists.
  const moods = useRemote<Genre[]>(`moods:${lang}`, () => api.moods());
  const all = useRemote<AnyGenre[]>(`genres-all:${lang}:${lastfm}`, () => api.allGenres());
  const genres = { ...all, ...(all.status === "ok" ? { data: all.data.map((g) => ({ ...g, id: g.id ?? `tag:${g.tag}` })) } : {}) } as typeof all;

  return (
    <div id={id} className="flex flex-col gap-4 rounded-[16px] bg-surface-2 p-3 ring-1 ring-line">
      <ChipRow label={t.search.exploreMoods} list={moods} />
      <div>
        <GenreChips label={t.search.exploreGenres} list={genres} />
        {lastfm && <AnyGenreInput />}
      </div>
    </div>
  );
}

/** YouTube Music's genres open their page by id; Last.fm's only ones by name. */
function GenreChips({ label, list }: { label: string; list: Remote<AnyGenre[]> & { retry: () => void } }) {
  const t = useT();
  return (
    <div>
      <p className="mb-2.5 px-1 text-xs font-medium text-fg-2">{label}</p>
      {list.status === "loading" && (
        <div aria-label={t.common.loading} className="flex flex-wrap gap-2">
          {Array.from({ length: 12 }, (_, i) => (
            <span key={i} className="skeleton h-9 rounded-full" style={{ width: `${64 + ((i * 23) % 56)}px` }} />
          ))}
        </div>
      )}
      {list.status === "error" && (
        <p className="px-1 text-sm text-fg-2">
          {list.message}{" "}
          <button type="button" onClick={list.retry} className="font-medium text-fg underline-offset-2 hover:underline">
            {t.common.retry}
          </button>
        </p>
      )}
      {list.status === "ok" && (
        <ul className="flex flex-wrap gap-2">
          {list.data.map((g) => (
            <li key={`${g.id}|${g.tag}`}>
              <Link
                to={g.id && !g.id.startsWith("tag:") ? paths.genre(g.id) : paths.tag(g.tag ?? g.name)}
                state={{ name: g.name }}
                className="block h-9 rounded-full bg-surface-3 px-4 text-sm leading-9 transition-colors hover:bg-surface-4"
              >
                {g.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Any genre, typed ("trip hop", "zeuhl"): Last.fm knows far more than the list. */
function AnyGenreInput() {
  const t = useT();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (typed.trim()) navigate(paths.tag(typed.trim().toLowerCase()));
      }}
      className="mt-2.5"
    >
      <input
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        maxLength={60}
        placeholder={t.genres.anyGenre}
        aria-label={t.genres.anyGenre}
        className="h-9 w-full max-w-xs rounded-full bg-surface-1 px-3.5 text-sm ring-1 ring-line outline-none placeholder:text-fg-3 focus:ring-accent"
      />
    </form>
  );
}
