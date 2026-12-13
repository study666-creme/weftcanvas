const samples = {
  projects: ["wave", "facade", "clouds"],
  assets: ["serum", "poppies", "figure"],
  history: ["nocturne", "tidal", "stars"],
};

/** Small decorative covers. These are kept outside the user's actual lists. */
export function LibraryArt({ kind }: { kind: keyof typeof samples }) {
  return (
    <div className={"wc-library-art is-" + kind} aria-hidden="true">
      {samples[kind].map((art) => (
        <img
          src={"/inspiration/" + art + ".webp"}
          alt=""
          loading="lazy"
          draggable={false}
          key={art}
        />
      ))}
    </div>
  );
}
