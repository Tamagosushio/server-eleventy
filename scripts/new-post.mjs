import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");
const blogsDir = path.join(projectRoot, "src", "blogs");
const packageJsonPath = path.join(projectRoot, "package.json");

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ISSUE_NUMBER_PATTERN = /^[1-9]\d*$/;
const FORBIDDEN_TAGS = new Set(["blogs", "apps"]);

const ISSUE_SECTION_MAP = new Map([
  ["記事タイトル案", "title"],
  ["スラッグ", "slug"],
  ["記事の概要", "description"],
  ["構成メモ", "outline"],
  ["参考資料・画像メモ", "references"],
]);

class CliError extends Error {
  constructor(message, { showUsage = false } = {}) {
    super(message);
    this.name = "CliError";
    this.showUsage = showUsage;
  }
}

function printUsage(write = console.log) {
  write(
`使い方:
  npm run new:post -- <slug> [オプション]

引数:
  <slug>                 記事ディレクトリ名（半角英小文字・数字・ハイフンのみ）

オプション:
      --issue <number>      指定した GitHub Issue から記事情報を取り込む
  -t, --title <text>        記事タイトル（省略時は <slug> を仮設定）
  -d, --description <text>  記事の概要（省略時は空文字）
      --tags <a,b>          カンマ区切りのタグ（例: "C++,OpenSiv3D"）
      --date <YYYY-MM-DD>   公開日（省略時は実行日のローカル日付）
  -h, --help                このヘルプを表示

例:
  npm run new:post -- my-first-post
  npm run new:post -- --issue 10
  npm run new:post -- my-new-post --title "記事タイトル" --description "記事の概要" --tags "C++,OpenSiv3D"`
  );
}

function formatLocalDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isValidDateString(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year
    && parsed.getMonth() === month - 1
    && parsed.getDate() === day
  );
}

function parseTags(rawTags) {
  if (!rawTags) {
    return [];
  }
  const uniqueTags = new Set(
    rawTags
      .split(",")
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0)
  );
  return [...uniqueTags];
}

function resolveRepository() {
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  } catch (error) {
    throw new CliError(`package.json の読み込みに失敗しました: ${error.message}`);
  }
  const rawUrl = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
  const match = rawUrl?.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (!match) {
    throw new CliError("package.json の repository.url から GitHub レポジトリを特定できませんでした。");
  }
  return { owner: match[1], repo: match[2] };
}

async function fetchIssue(issueNumber) {
  const { owner, repo } = resolveRepository();
  const url = `https://api.github.com/repos/${owner}/${repo}/issues/${issueNumber}`;
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "server-eleventy-new-post",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  let response;
  try {
    response = await fetch(url, { headers });
  } catch (error) {
    throw new CliError(`GitHub API への接続に失敗しました: ${error.message}`);
  }

  if (response.status === 404) {
    throw new CliError(`Issue #${issueNumber} が見つかりませんでした。`);
  }
  if (response.status === 403 || response.status === 429) {
    throw new CliError(`GitHub API のアクセスが拒否されました。(HTTP ${response.status})`);
  }
  if (!response.ok) {
    throw new CliError(`Issue #${issueNumber} の取得に失敗しました。(HTTP ${response.status})`);
  }

  const data = await response.json();
  if (data.pull_request) {
    throw new CliError(`#${issueNumber} は Issue ではなく Pull Request です。`);
  }

  return {
    number: data.number,
    title: data.title ?? "",
    body: data.body ?? "",
  };
}

function parseIssueFormBody(body) {
  const sections = {
    title: "",
    slug: "",
    description: "",
    outline: "",
    references: "",
  };
  const buffers = new Map();
  let currentKey = null;

  for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
    const headingMatch = line.match(/^### (.+)$/);
    if (headingMatch && ISSUE_SECTION_MAP.has(headingMatch[1].trim())) {
      currentKey = ISSUE_SECTION_MAP.get(headingMatch[1].trim());
      if (!buffers.has(currentKey)) {
        buffers.set(currentKey, []);
      }
      continue;
    }
    if (currentKey) {
      buffers.get(currentKey).push(line);
    }
  }

  for (const [key, lines] of buffers) {
    const value = lines.join("\n").trim();
    sections[key] = value === "_No response_" ? "" : value;
  }

  return sections;
}

function stripIssueTitlePrefix(issueTitle) {
  return issueTitle.replace(/^\[post\]\s*/i, "").trim();
}

function buildIssueComment({ number, outline, references }) {
  const blocks = [`Issue: #${number}`];
  if (outline) {
    blocks.push(`## 構成メモ\n${outline}`);
  }
  if (references) {
    blocks.push(`## 参考資料・画像メモ\n${references}`);
  }
  const safeContent = blocks.join("\n\n").replaceAll("-->", "--\\>");
  return `<!--\n${safeContent}\n-->`;
}

function buildPostContent({ title, date, description, tags, issueNotes }) {
  const formattedTags = tags.map((tag) => JSON.stringify(tag)).join(", ");
  const lines = [
    "---",
    `title: ${JSON.stringify(title)}`,
    `date: ${date}`,
    `description: ${JSON.stringify(description)}`,
    "# image:",
    '#   url: "thumbnail.png"',
    '#   alt: ""',
    `tags: [${formattedTags}]`,
    "---",
    "",
  ];
  if (issueNotes) {
    lines.push(buildIssueComment(issueNotes), "");
  }
  lines.push("## はじめに", "");
  return lines.join("\n");
}

function parseCliArgs(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        issue: { type: "string" },
        title: { type: "string", short: "t" },
        description: { type: "string", short: "d" },
        tags: { type: "string" },
        date: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new CliError(
      `不正な引数の指定です。\n${error.message}`,
      { showUsage: true }
    );
  }

  const { values, positionals } = parsed;
  if (values.help) {
    return { help: true };
  }

  let issueNumber = null;
  if (values.issue !== undefined) {
    const rawIssue = values.issue.trim();
    if (!ISSUE_NUMBER_PATTERN.test(rawIssue)) {
      throw new CliError(`Issue 番号は正の整数で指定してください: "${values.issue}"`);
    }
    issueNumber = Number(rawIssue);
  }

  if (positionals.length === 0 && issueNumber === null) {
    throw new CliError("スラッグまたは --issue を指定してください。", { showUsage: true });
  }

  if (positionals.length > 1) {
    throw new CliError(
      "位置引数は <slug> の1つだけ指定してください。",
      { showUsage: true },
    );
  }

  const date = values.date ?? formatLocalDate();
  if (!isValidDateString(date)) {
    throw new CliError(`日付は実在する YYYY-MM-DD 形式で指定してください: "${date}"`);
  }

  const tags = parseTags(values.tags);
  const invalidTags = tags.filter((tag) => FORBIDDEN_TAGS.has(tag));
  if (invalidTags.length > 0) {
    throw new CliError(`システム予約タグ（${invalidTags.join(", ")}）は記事の tags に指定できません。`);
  }

  return {
    help: false,
    issueNumber,
    slug: positionals[0]?.trim(),
    title: values.title,
    description: values.description,
    tags,
    date,
  };
}

function resolvePostOptions(cliOptions, issue) {
  const fields = issue ? parseIssueFormBody(issue.body) : null;
  const slug = cliOptions.slug || fields?.slug || "";
  if (!slug) {
    throw new CliError(
      "スラッグが指定されていません。Issue のスラッグ欄を記入するか、位置引数で <slug> を指定してください。",
      { showUsage: true },
    );
  }
  if (!SLUG_PATTERN.test(slug)) {
    throw new CliError(`不正なスラッグ名です: "${slug}"\n半角英小文字・数字・ハイフンで指定してください。`);
  }

  const fallbackTitle = issue ? (fields.title || stripIssueTitlePrefix(issue.title) || slug) : slug;

  return {
    slug,
    title: cliOptions.title ?? fallbackTitle,
    description: cliOptions.description ?? (fields?.description || ""),
    tags: cliOptions.tags,
    date: cliOptions.date,
    issueNotes: issue ? { number: issue.number, outline: fields.outline, references: fields.references } : null,
  };
}

function resolvePostPaths(slug) {
  const postDir = path.resolve(blogsDir, slug);
  if (path.dirname(postDir) !== blogsDir) {
    throw new CliError(`出力先パスを解決できませんでした。: ${postDir}`);
  }
  const postFile = path.join(postDir, "index.md");
  if (existsSync(postDir) || existsSync(postFile)) {
    throw new CliError(
      `既に同じスラッグの記事またはディレクトリが存在します: ${path.relative(projectRoot, postDir)}`,
    );
  }

  return { postDir, postFile };
}

async function main() {
  const cliOptions = parseCliArgs(process.argv.slice(2));
  if (cliOptions.help) {
    printUsage();
    return;
  }

  const issue = cliOptions.issueNumber !== null ? await fetchIssue(cliOptions.issueNumber) : null;
  const options = resolvePostOptions(cliOptions, issue);
  const { postDir, postFile } = resolvePostPaths(options.slug);
  const content = buildPostContent(options);
  mkdirSync(postDir);
  writeFileSync(postFile, content, { encoding: "utf8", flag: "wx" });
  console.log(`記事のひな形を作成しました: ${path.relative(projectRoot, postFile)}`);
}

try {
  await main();
} catch (error) {
  if (error instanceof CliError) {
    console.error(`エラー: ${error.message}`);
    if (error.showUsage) {
      console.error("");
      printUsage(console.error);
    }
  } else if (error?.code === "EEXIST") {
    console.error("エラー: 出力先に同名のファイルまたはディレクトリがすでに存在します。");
  } else {
    console.error("予期しないエラーが発生しました:");
    console.error(error instanceof Error ? error.stack : String(error));
  }
  process.exitCode = 1;
}
