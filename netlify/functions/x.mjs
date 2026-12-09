// pc-qq.net/x  使い捨てコード置き場
//   GET  /x        … 投稿フォーム（スマホ用）
//   POST /x        … 合言葉付きで投稿 → 4桁番号を返す
//   GET  /x/1234   … コード本文を返す（irm pc-qq.net/x/1234 | iex）
// 保存先: Netlify Blobs（store "x"）。30分で期限切れ。
// 期限切れは「取得時」と「投稿時の一括掃除」で消すのでスケジュール関数は不要。
// 環境変数: X_PASS（合言葉）

import { getStore } from "@netlify/blobs";
import { randomInt, createHash, timingSafeEqual } from "node:crypto";

const TTL_MS = 30 * 60 * 1000;
const MAX_BYTES = 64 * 1024;

const store = () => getStore({ name: "x", consistency: "strong" });

export const config = { path: ["/x", "/x/", "/x/:id"] };

export default async (req, context) => {
  const id = context.params?.id;
  if (!id && req.method === "GET") return html(FORM);
  if (!id && req.method === "POST") return post(req);
  if (id && req.method === "GET") return get(id);
  return new Response("Method Not Allowed", { status: 405 });
};

// ---------- 取得 ----------
async function get(id) {
  if (!/^\d{4}$/.test(id)) return psMsg("番号が不正です");
  const s = store();
  const r = await s.getWithMetadata(id);
  if (!r) return psMsg(`x/${id} は存在しないか期限切れです`);
  const { data, metadata: m } = r;
  if (Date.now() > m.exp) {
    await s.delete(id);
    return psMsg(`x/${id} は期限切れです`);
  }
  if (m.once) await s.delete(id);
  const body = m.type === "cmd" ? wrapCmd(data) : data.replace(/^﻿/, "");
  return text(body);
}

// cmd用: base64で埋め込み → %TEMP%に Shift_JIS + CRLF の .cmd を書いて実行 → 削除
function wrapCmd(src) {
  const norm = "@echo off\r\n" + src.replace(/^﻿/, "").replace(/\r?\n/g, "\r\n");
  const b64 = Buffer.from(norm, "utf8").toString("base64");
  return [
    `$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))`,
    `$f=Join-Path $env:TEMP ('x_'+[guid]::NewGuid().ToString('N')+'.cmd')`,
    `[IO.File]::WriteAllText($f,$t,[Text.Encoding]::GetEncoding(932))`,
    `try { & cmd.exe /c $f } finally { Remove-Item $f -ErrorAction SilentlyContinue }`,
    ``,
  ].join("\n");
}

// 見つからない時も iex でそのまま読めるメッセージを返す（irm が例外で落ちないように200）
const psMsg = (msg) => text(`Write-Warning '${msg.replace(/'/g, "''")}'\n`);

// ---------- 投稿 ----------
async function post(req) {
  const pass = process.env.X_PASS;
  if (!pass) return json({ error: "X_PASS が未設定です" }, 500);

  let b;
  try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }

  if (!safeEq(String(b.pass ?? ""), pass)) {
    await new Promise((r) => setTimeout(r, 1500));
    return json({ error: "合言葉が違います" }, 401);
  }
  const code = String(b.code ?? "");
  if (!code.trim()) return json({ error: "コードが空です" }, 400);
  if (Buffer.byteLength(code, "utf8") > MAX_BYTES) return json({ error: "64KBまでです" }, 413);

  const s = store();
  await purge(s);

  let id = null;
  for (let i = 0; i < 30 && !id; i++) {
    const c = String(randomInt(1000, 10000));
    if (!(await s.getMetadata(c))) id = c;
  }
  if (!id) return json({ error: "空き番号がありません" }, 503);

  const exp = Date.now() + TTL_MS;
  await s.set(id, code, {
    metadata: { exp, type: b.type === "cmd" ? "cmd" : "ps", once: !!b.once },
  });
  return json({ id, exp });
}

async function purge(s) {
  const { blobs } = await s.list();
  const now = Date.now();
  await Promise.all(
    blobs.map(async ({ key }) => {
      const m = await s.getMetadata(key);
      if (!m || !(now <= m.metadata?.exp)) await s.delete(key);
    })
  );
}

function safeEq(a, b) {
  const h = (v) => createHash("sha256").update(v).digest();
  return timingSafeEqual(h(a), h(b));
}

// ---------- レスポンス ----------
const NOCACHE = { "cache-control": "no-store", "x-robots-tag": "noindex" };
const text = (body) =>
  new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", ...NOCACHE } });
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", ...NOCACHE } });
const html = (body) =>
  new Response(body, { headers: { "content-type": "text/html; charset=utf-8", ...NOCACHE } });

// ---------- フォーム ----------
const FORM = `<!doctype html>
<html lang="ja"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>x</title>
<style>
*{box-sizing:border-box}body{font:16px system-ui,sans-serif;margin:0;padding:12px;background:#f4f6f9;color:#26374f}
textarea,input[type=password]{width:100%;font:14px ui-monospace,Consolas,monospace;padding:8px;border:1px solid #bcc6d4;border-radius:6px}
textarea{height:45vh}.row{display:flex;gap:12px;align-items:center;margin:10px 0;flex-wrap:wrap}
button{font-size:16px;padding:10px 16px;border:0;border-radius:6px;background:#4779bd;color:#fff}
button.sub{background:#8a96a8}#out{margin-top:16px;padding:14px;background:#fff;border-radius:8px;display:none}
#num{font-size:56px;font-weight:700;letter-spacing:4px}#cmd{font:15px ui-monospace,Consolas,monospace;word-break:break-all}
#err{color:#dd4335;font-weight:700}
#tips{margin-top:20px;font-size:14px}#tips summary{color:#4779bd;font-weight:700;padding:6px 0}
#tips dt{font-weight:700;margin-top:10px}#tips dd{margin:4px 0 0 0}
#tips code{display:block;margin-top:4px;padding:6px;background:#fff;border-radius:4px;word-break:break-all;font:13px ui-monospace,Consolas,monospace}
</style></head><body>
<input id="pass" type="password" placeholder="合言葉" autocomplete="current-password">
<div class="row"><button class="sub" id="paste" type="button">クリップボードから貼付</button>
<button class="sub" id="clr" type="button">クリア</button></div>
<textarea id="code" placeholder="PowerShell / cmd のコード" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false"></textarea>
<div class="row">
<label><input type="radio" name="t" value="ps" checked> PowerShell</label>
<label><input type="radio" name="t" value="cmd"> cmd</label>
<label><input type="checkbox" id="once"> 1回取得で消す</label>
</div>
<button id="go">発行</button> <span id="err"></span>
<div id="out"><div id="num"></div><div id="cmd"></div><div id="exp"></div>
<div class="row"><button class="sub" id="cp" type="button">コマンドをコピー</button></div></div>
<details id="tips"><summary>うまく動かないとき</summary>
<dl>
<dt>TLSエラーで irm が失敗（古いWin10）</dt>
<dd>先にこれを打ってから irm し直す<br><code>[Net.ServicePointManager]::SecurityProtocol='Tls12'</code></dd>
<dt>UTM・プロキシのある会社で繋がらない</dt>
<dd>スマホのテザリングに一時的に繋ぎ替える</dd>
<dt>引用符が化ける・余計な文字が入る</dt>
<dd>Claudeのコードはコードブロック右上のコピーボタンで取る。cmdモードは“ ” ‘ ’ に特に注意</dd>
<dt>管理者権限が要るコマンド</dt>
<dd>Win+X →「ターミナル（管理者）」で実行</dd>
<dt>WARNING が出る</dt>
<dd>番号違い・30分の期限切れ・「1回取得で消す」で取得済み のどれか</dd>
</dl></details>
<script>
const $=id=>document.getElementById(id);
try{$('pass').value=localStorage.getItem('xpass')||''}catch(e){}
$('paste').onclick=async()=>{try{$('code').value=await navigator.clipboard.readText()}catch(e){$('err').textContent='貼付不可'}};
$('clr').onclick=()=>{$('code').value='';$('out').style.display='none'};
$('go').onclick=async()=>{
  $('err').textContent='';$('go').disabled=true;
  try{
    const r=await fetch('/x',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
      pass:$('pass').value,code:$('code').value,
      type:document.querySelector('input[name=t]:checked').value,once:$('once').checked})});
    const j=await r.json();
    if(!r.ok)throw new Error(j.error||r.status);
    try{localStorage.setItem('xpass',$('pass').value)}catch(e){}
    const c='irm pc-qq.net/x/'+j.id+' | iex';
    $('num').textContent=j.id;$('cmd').textContent=c;
    $('exp').textContent=new Date(j.exp).toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'})+' まで有効';
    $('cp').onclick=()=>navigator.clipboard.writeText(c);
    $('out').style.display='block';
  }catch(e){$('err').textContent=e.message}
  $('go').disabled=false;
};
</script></body></html>`;
