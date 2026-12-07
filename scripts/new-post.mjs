import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");
const blogsDir = path.join(projectRoot, "src", "blogs");

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FORBIDDEN_TAGS = new Set(["blogs", "apps"]);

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
  -t, --title <text>        記事タイトル（省略時は <slug> を仮設定）
  -d, --description <text>  記事の概要（省略時は空文字）
      --tags <a,b>          カンマ区切りのタグ（例: "C++,OpenSiv3D"）
      --date <YYYY-MM-DD>   公開日（省略時は実行日のローカル日付）
  -h, --help                このヘルプを表示

例:
  npm run new:post -- my-first-post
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

function buildPostContent({ title, date, description, tags }) {
  const formattedTags = tags.map((tag) => JSON.stringify(tag)).join(", ");
  return [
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
    "## はじめに",
    "",
  ].join("\n");
}

function parseCliArgs(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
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
  if (positionals.length === 0) {
    throw new CliError("スラッグを指定してください。", { showUsage: true });
  }

  if (positionals.length > 1) {
    throw new CliError(
      "位置引数は <slug> の1つだけ指定してください。",
      { showUsage: true },
    );
  }

  const slug = positionals[0].trim();
  if (!SLUG_PATTERN.test(slug)) {
    throw new CliError(
      `不正なスラッグ名です: "${slug}"\n半角英小文字・数字・ハイフンで指定してください。`,
    );
  }

  const date = values.date ?? formatLocalDate();
  if (!isValidDateString(date)) {
    throw new CliError(`日付は実在する YYYY-MM-DD 形式で指定してください: "${date}"`);
  }

  const tags = parseTags(values.tags);
  const invalidTags = tags.filter((tag) => FORBIDDEN_TAGS.has(tag));
  if (invalidTags.length > 0) {
    throw new CliError(
      `システム予約タグ（${invalidTags.join(", ")}）は記事の tags に指定できません。`,
    );
  }

  return {
    help: false,
    slug,
    title: values.title ?? slug,
    description: values.description ?? "",
    tags,
    date,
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

function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    return;
  }
  const { postDir, postFile } = resolvePostPaths(options.slug);
  const content = buildPostContent(options);
  mkdirSync(postDir);
  writeFileSync(postFile, content, { encoding: "utf8", flag: "wx" });
  console.log(`記事のひな形を作成しました: ${path.relative(projectRoot, postFile)}`);
}

try {
  main();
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
