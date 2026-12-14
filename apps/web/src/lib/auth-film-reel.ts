export const authFilmsHaveSound = false;
export const authFilmsHaveCompact = false;

/** The optical centre of each shot stays in view on narrower screens. */
export const authFilmReel = [
  {
    src: "/film/meridian",
    title: "日冕时刻",
    caption: "The Meridian",
    position: "31% 50%",
    seconds: 14,
  },
  {
    src: "/film/shepherd",
    title: "遥远行星",
    caption: "Far Beyond",
    position: "32% 50%",
    seconds: 16,
  },
  {
    src: "/film/solstice",
    title: "极光之下",
    caption: "Under the Aurora",
    position: "35% 50%",
    seconds: 14,
  },
] as const;
