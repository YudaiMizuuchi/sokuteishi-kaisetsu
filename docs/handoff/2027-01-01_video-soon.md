# 公開前の動画の案内ページ（2027年1月1日）

- 本（PDF・Kindle・紙）の QR コードは、公開前の動画にも付ける。行き先はサイトの `/video/<slug>/`。動画のページは公開済みのものだけなので、公開前の動画には、公開の日時と YouTube へのリンクを出す案内ページ（`src/video-soon.njk`、noindex）を作った。
- 材料は `data/master/video_yotei.yaml`（id・YouTube の ID・秒数）。題・slug・公開の日時は `video_pages.yaml` から取る。法改正と新傾向のシリーズの3本だけは、題なども `video_yotei.yaml` に書いてある。
- `videos.yaml` に動画を足すと、**同じ URL が本物のページに替わる**。`video_yotei.yaml` から消さなくてよい。
- **`video_pages.yaml` の slug は変えない。** 印刷した本の QR コードの行き先になる。
- 案内ページは、一覧（`/video/`）と `sitemap.xml` には出さない。
