// ステップ学習の進み具合の、クラウド（Supabase の course_progress）の読み書き。client を引数に取るので、偽物で試せる。
// 表は supabase/course_progress.sql。1人につき、テーマごとに1行（本人の行だけを読み書きできる）。

/** 自分の進み具合をすべて読む。戻り値は { テーマID: data } */
export async function fetchProgress(client) {
  const { data, error } = await client.from("course_progress").select("theme_id,data");
  if (error) throw error;
  return Object.fromEntries(data.map((r) => [r.theme_id, r.data]));
}

/** テーマの進み具合を書く（あれば上書き） */
export async function saveThemes(client, userId, themes) {
  const rows = Object.entries(themes).map(([theme_id, data]) => ({ user_id: userId, theme_id, data, updated_at: new Date().toISOString() }));
  if (!rows.length) return;
  const { error } = await client.from("course_progress").upsert(rows, { onConflict: "user_id,theme_id" });
  if (error) throw error;
}

/** 自分の進み具合をすべて消す */
export async function deleteProgress(client) {
  const { error } = await client.from("course_progress").delete().not("theme_id", "is", null);
  if (error) throw error;
}
