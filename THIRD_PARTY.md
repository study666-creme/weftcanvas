# Third-Party Dependency Register

Versions are pinned by `pnpm-lock.yaml`. Recheck this table before a public or
commercial release.

| Package                    | Purpose                                                   | License reviewed |
| -------------------------- | --------------------------------------------------------- | ---------------- |
| React / React DOM          | Browser UI runtime                                        | MIT              |
| Vite / React plugin        | Development and production build                          | MIT              |
| TypeScript                 | Type checking                                             | Apache-2.0       |
| `@xyflow/react`            | Viewport, node, and edge primitives                       | MIT              |
| Zustand                    | Application state                                         | MIT              |
| `use-sync-external-store`  | React-compatible external store bridge                    | MIT              |
| Lucide React               | Interface icons                                           | ISC              |
| Zod                        | Runtime contract validation                               | MIT              |
| Hono / `@hono/node-server` | Product API routing and Node HTTP adapter                 | MIT              |
| tsx                        | Local TypeScript API development runtime                  | MIT              |
| `pg` / `@types/pg`         | PostgreSQL client and TypeScript declarations             | MIT              |
| Vitest                     | Unit tests                                                | MIT              |
| Playwright                 | Browser verification                                      | Apache-2.0       |
| Three.js / `@types/three`  | On-demand 3D director-stage runtime and type declarations | MIT              |
| fflate                     | 流式 ZIP 读写（完整项目备份/恢复，web 端）                | MIT              |
| undici                     | 受控出网 HTTP 传输（API SSRF 防线的 dispatcher）          | MIT              |

No source from these packages is copied into product modules. Their normal
package distributions and required license notices remain intact.

## Studio artwork and fonts

The locally served **Canvas SC** variable typeface is a renamed subset of
Noto Sans SC, from [@fontsource-variable/noto-sans-sc 5.3.2](https://www.npmjs.com/package/@fontsource-variable/noto-sans-sc/v/5.3.2).
The original copyright and SIL Open Font License 1.1 travel with the typeface in
[`apps/web/public/fonts/OFL-CanvasSC.txt`](apps/web/public/fonts/OFL-CanvasSC.txt).

The following reference photographs are retained as resized WebP images
under the [Unsplash License](https://unsplash.com/license). The sea and
skincare covers have additional color adjustments. They are not offered as a
stock-photo download collection. Names refer to `apps/web/public/inspiration/`.

| Cover           | Original photo                                                                 |
| --------------- | ------------------------------------------------------------------------------ |
| `road.webp`     | [Desert road](https://images.unsplash.com/photo-1500530855697-b586d89ba3ee)    |
| `stars.webp`    | [Mountain night](https://images.unsplash.com/photo-1519681393784-d120267933ba) |
| `wave.webp`     | [Ocean surface](https://images.unsplash.com/photo-1518837695005-2083093ee35b)  |
| `nocturne.webp` | [Night sky](https://images.unsplash.com/photo-1519608487953-e999c86e7455)      |
| `clouds.webp`   | [Clouds](https://images.unsplash.com/photo-1536514498073-50e69d39c6cf)         |
| `facade.webp`   | [Architecture](https://images.unsplash.com/photo-1518005020951-eccb494ad742)   |
| `interior.webp` | [Interior](https://images.unsplash.com/photo-1600210492486-724fe5c67fb0)       |
| `poppies.webp`  | [Flowers](https://images.unsplash.com/photo-1490750967868-88aa4486c946)        |
| `serum.webp`    | [Skincare](https://images.unsplash.com/photo-1608571423902-eed4a5ad8108)       |
| `table.webp`    | [Food](https://images.unsplash.com/photo-1504674900247-0877df9cc836)           |
| `nebula.webp`   | [Nebula](https://images.unsplash.com/photo-1462331940025-496dfbfc7564)         |
| `concert.webp`  | [Concert](https://images.unsplash.com/photo-1492684223066-81342ee5ff30)        |
| `pigment.webp`  | [Ink](https://images.unsplash.com/photo-1541701494587-cb58502866ab)            |
| `alpine.webp`   | [Alpine lake](https://images.unsplash.com/photo-1470770841072-f978cf4d019e)    |
| `arcade.webp`   | [Arcade](https://images.unsplash.com/photo-1550745165-9bc0b252726f)            |
| `canopy.webp`   | [Forest](https://images.unsplash.com/photo-1500673922987-e212871fec22)         |
| `gouache.webp`  | [Painting](https://images.unsplash.com/photo-1541961017774-22349e4a1262)       |
| `bottle.webp`   | [Bottle](https://images.unsplash.com/photo-1602143407151-7111542de6e8)         |
| `marble.webp`   | [Marbling](https://images.unsplash.com/photo-1604871000636-074fa5117945)       |
| `cinema.webp`   | [Cinema](https://images.unsplash.com/photo-1489599849927-2ee91cede3ba)         |
| `tidepool.webp` | [Tidal shore](https://images.unsplash.com/photo-1511300636408-a63a89df3482)    |

## Model picker marks

Vendor identification uses selected monochrome paths from
[Simple Icons](https://github.com/simple-icons/simple-icons) (CC0 1.0) and
[LobeHub Icons](https://github.com/lobehub/lobe-icons) (MIT).
Trademarks belong to their respective owners. Their use does not imply endorsement.

> MIT License
>
> Copyright (c) 2023 LobeHub
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## Vendored skill content

`apps/web/src/content/curated-skills/` carries six MIT-licensed Agent Skills as
plain text (no code, no scripts, no archives). They are not dependencies and are
never executed: the user must explicitly import one into their own skill library.
Each upstream LICENSE is stored under `licenses/`, and the source repository,
pinned commit, and upstream/local SHA-256 are recorded in that directory's
`ATTRIBUTION.md`.

| Source repository                   | License | Local directory              |
| ----------------------------------- | ------- | ---------------------------- |
| `blader/humanizer`                  | MIT     | `humanizer/`                 |
| `coreyhaines31/marketingskills`     | MIT     | `image-prompts/`             |
| `arnabbagxd/Brand-building-skills`  | MIT     | `brand-voice/`               |
| `kaomei/hand-drawn-video-prompts`   | MIT     | `hand-drawn-video/`          |
| `content-designer/ux-writing-skill` | MIT     | `ux-writing/`                |
| `wshobson/agents`                   | MIT     | `visual-design-foundations/` |
