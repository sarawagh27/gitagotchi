import { USERNAME_RE } from '../src/config.js';

let page: Promise<string> | undefined;

/** The built page. It can't change within a deployment, so one read is enough. */
function indexHtml(origin: string): Promise<string> {
  page ??= fetch(new URL('/index.html', origin)).then((response) => {
    if (!response.ok) throw new Error(`index.html answered ${response.status}`);
    return response.text();
  });
  page.catch(() => (page = undefined));
  return page;
}

/** GET /@octocat: the normal page, with link previews that show octocat's pet. */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const user = url.searchParams.get('user') ?? url.pathname.replace(/^\/@/, '');
  let html = await indexHtml(url.origin);
  if (USERNAME_RE.test(user)) {
    const home = 'https://gitagotchi.vercel.app/';
    html = html
      .replace(/(<meta\s+property="og:title"\s+content=")[^"]*/, `$1${user}'s GitHub, as a pet`)
      .replace(
        /(<meta\s+property="og:image"\s+content=")[^"]*/,
        `$1${home}api?user=${user}&amp;style=preview`,
      )
      .replace(/(<meta\s+property="og:url"\s+content=")[^"]*/, `$1${home}@${user}`)
      .replace(/(<link\s+rel="canonical"\s+href=")[^"]*/, `$1${home}@${user}`);
  }
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=0, s-maxage=86400',
    },
  });
}
