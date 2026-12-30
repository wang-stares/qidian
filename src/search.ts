import type { pinyin as PinyinFn } from "pinyin-pro";
import type { AppEntry } from "./types";

/**
 * 拼音库体积接近主包一半，按需加载：
 * 首屏不解析拼音字典，搜索框首次输入或空闲时再加载，加载完成后重建索引并刷新结果。
 */
let pinyinFn: typeof PinyinFn | null = null;
let pinyinGeneration = 0;
let pinyinLoading: Promise<void> | null = null;

export function pinyinLoaded(): boolean {
  return pinyinFn !== null;
}

/** 拼音库就绪后自增，供调用方判断是否需要失效已缓存的搜索索引。 */
export function searchIndexGeneration(): number {
  return pinyinGeneration;
}

export function loadPinyin(): Promise<void> {
  if (pinyinFn) return Promise.resolve();
  if (!pinyinLoading) {
    pinyinLoading = import("pinyin-pro")
      .then((mod) => {
        pinyinFn = mod.pinyin;
        pinyinGeneration += 1;
      })
      .catch(() => {
        // 加载失败时退化为无拼音匹配，下次调用仍可重试。
        pinyinLoading = null;
      });
  }
  return pinyinLoading;
}

/** 窗口隐藏或内存回收时清空拼音转换缓存，需要时再按需重建。 */
export function clearPinyinCache(): void {
  pinyinFormCache.clear();
}

/**
 * 搜索索引：把应用拆成名称、紧凑名、分词、拼音、路径等多个字段，
 * 每个字段按匹配质量给不同分值，避免「能搜到但排在后面」和短词误命中。
 */
export interface SearchIndex {
  name: string;
  nameCompact: string;
  nameWords: string[];
  nameAbbr: string;
  /** 词首缩写 + 后续单词：Visual Studio Code → visual / vstudio / vscode。 */
  nameVariants: string[];
  namePinyin: string;
  nameInitials: string;
  /** 保留原文拉丁部分的混合拼音：QQ音乐 → qqyinyue，微信 WeChat → weixinwechat。 */
  namePinyinMixed: string;
  publisher: string;
  publisherPinyin: string;
  publisherInitials: string;
  publisherPinyinMixed: string;
  category: string;
  version: string;
  /** 安装目录 / 快捷方式中的有效目录名与文件名（含去空格形式）。 */
  pathSegments: string[];
}

const HAN = /\p{Script=Han}/u;

/** 全角转半角、去除音调符号、统一小写与分隔符。 */
export function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** 在 CamelCase / 数字与字母交界处插入空格，让 VSCode 也能按 code 命中。 */
function splitCompound(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([\p{Script=Han}])([A-Za-z0-9])/gu, "$1 $2")
    .replace(/([A-Za-z0-9])([\p{Script=Han}])/gu, "$1 $2");
}

type PinyinForms = { full: string; initials: string; mixed: string };
const EMPTY_PINYIN_FORMS: PinyinForms = { full: "", initials: "", mixed: "" };
/** 应用名 / 发布者在重建索引与选择器搜索时会反复转换，按原文缓存并限制大小。 */
const pinyinFormCache = new Map<string, PinyinForms>();
const PINYIN_CACHE_LIMIT = 600;

/**
 * 一次转换得到全拼、首字母与混合拼音：
 * - 全拼与首字母来自同一次逐字转换，不再分别调用两次 pinyin-pro；
 * - 纯中文名称的混合拼音与全拼相同，只有中英/数字混排时才需要第二次调用；
 * 结果按原文缓存，分类改名或重新加载索引时无需重算。
 */
function pinyinForms(raw: string): PinyinForms {
  if (!pinyinFn || !HAN.test(raw)) return EMPTY_PINYIN_FORMS;
  const cached = pinyinFormCache.get(raw);
  if (cached) {
    // Map 按插入顺序淘汰；命中后重新插入，保持真正的 LRU 顺序。
    pinyinFormCache.delete(raw);
    pinyinFormCache.set(raw, cached);
    return cached;
  }
  const syllables = pinyinFn(raw, { toneType: "none", type: "array", nonZh: "removed" });
  const full = normalizeText(syllables.join("")).replace(/ /g, "");
  const initials = normalizeText(
    syllables.map((syllable) => syllable[0] ?? "").join(""),
  ).replace(/ /g, "");
  let mixed = full;
  if (/[A-Za-z0-9]/.test(raw)) {
    // 混合语言拼音：中文转拼音、原文中的英文/数字原样保留。
    // 用于 QQ音乐 → qqyinyue、微信 WeChat → weixinwechat 这类中英混排名称。
    const parts = pinyinFn(raw, { toneType: "none", type: "array", nonZh: "consecutive" });
    mixed = normalizeText(parts.join(" ")).replace(/ /g, "");
  }
  const result: PinyinForms = { full, initials, mixed };
  if (pinyinFormCache.size >= PINYIN_CACHE_LIMIT) {
    const oldest = pinyinFormCache.keys().next().value;
    if (oldest !== undefined) pinyinFormCache.delete(oldest);
  }
  pinyinFormCache.set(raw, result);
  return result;
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

/** 这些目录名几乎出现在所有安装路径里，参与匹配会让任意关键词命中全部应用。 */
const GENERIC_PATH_SEGMENTS = new Set([
  "program", "programs", "programfiles", "programfilesx86", "programdata",
  "files", "common", "commonfiles", "windows", "system32", "syswow64", "winsxs",
  "users", "user", "public", "default", "appdata", "local", "locallow", "roaming",
  "temp", "tmp", "cache", "caches", "data", "bin", "lib", "libs", "resources",
  "assets", "x64", "x86", "amd64", "arm64", "desktop", "start", "menu", "startmenu",
  "startup", "microsoft", "windowsapps", "dotnet", "node_modules", "dist", "build",
  "release", "installer", "update", "updater", "original",
]);

function pathSegments(value: string): string[] {
  return unique(
    value
      .split(/[\\/]+/)
      .map((segment) => normalizeText(splitCompound(segment)))
      .filter((segment) => {
        const compact = segment.replace(/ /g, "");
        return compact.length >= 3 && !GENERIC_PATH_SEGMENTS.has(compact);
      })
      .flatMap((segment) => [segment, segment.replace(/ /g, "")]),
  );
}

export function buildSearchIndex(app: AppEntry, categoryName: string): SearchIndex {
  const name = normalizeText(splitCompound(app.name));
  const nameWords = name.split(" ").filter(Boolean);
  const asciiWords = nameWords.filter((word) => /^[a-z0-9]+$/.test(word));
  // 任意连续词段的「前缀首字母 + 末词」缩写：Microsoft Visual Studio Code
  // 可拼出 visual / vstudio / vscode，避免带厂名前缀时缩写失效。
  const nameVariants = unique(
    nameWords.flatMap((_, start) =>
      nameWords
        .slice(start)
        .map(
          (word, offset) =>
            nameWords
              .slice(start, start + offset)
              .map((prefix) => prefix[0] ?? "")
              .join("") + word,
        ),
    ),
  );
  const nameForms = pinyinForms(app.name);

  const publisherRaw = app.publisher ?? "";
  const publisher = normalizeText(splitCompound(publisherRaw));
  const publisherForms = pinyinForms(publisherRaw);

  const segments = unique(
    [app.installLocation ?? "", app.shortcutPath ?? ""].flatMap(pathSegments),
  );

  return {
    name,
    nameCompact: name.replace(/ /g, ""),
    nameWords,
    nameAbbr: asciiWords.map((word) => word[0] ?? "").join(""),
    nameVariants,
    namePinyin: nameForms.full,
    nameInitials: nameForms.initials,
    namePinyinMixed: nameForms.mixed,
    publisher,
    publisherPinyin: publisherForms.full,
    publisherInitials: publisherForms.initials,
    publisherPinyinMixed: publisherForms.mixed,
    category: normalizeText(categoryName),
    version: normalizeText(app.version ?? ""),
    pathSegments: segments,
  };
}

function exactPrefixContains(
  haystack: string,
  token: string,
  exact: number,
  prefix: number,
  contains: number,
): number {
  if (!haystack) return 0;
  if (haystack === token) return exact;
  if (haystack.startsWith(token)) return prefix;
  if (haystack.includes(token)) return contains;
  return 0;
}

/* ── 模糊匹配（参考 fzf 打分模型） ──────────────────────────────
 * fzf 的 FuzzyMatchV2 用「子序列 + 特殊位置奖励 + 间隔惩罚」打分：
 * 词首 / 字符串开头 / 驼峰边界加分，间隔越长扣分越多，连续命中额外加分，
 * 首个字符的位置奖励翻倍。这里保留同一套权重，改为 O(n·m) 的前缀最大值实现。
 */
const FUZZY_MATCH = 16;
const FUZZY_BOUNDARY = 8;
const FUZZY_BOUNDARY_WHITESPACE = 10;
const FUZZY_CONSECUTIVE = 4;
const FUZZY_FIRST_MULTIPLIER = 2;

function boundaryBonus(text: string, position: number): number {
  if (position === 0) return FUZZY_BOUNDARY_WHITESPACE;
  if (text[position - 1] === " ") return FUZZY_BOUNDARY_WHITESPACE;
  if (/[-_/.:]/.test(text[position - 1])) return FUZZY_BOUNDARY;
  return 0;
}

/**
 * 子序列模糊匹配得分，0 表示不匹配。
 * token 必须按顺序出现在 text 中；最短 3 个字符，避免短词放大噪声。
 */
export function fuzzyScore(text: string, token: string): number {
  const n = text.length;
  const m = token.length;
  if (m < 3 || m > n) return 0;

  // 先做子序列剪枝：不按顺序出现直接放弃，省掉 DP。
  let cursor = 0;
  for (const char of token) {
    const found = text.indexOf(char, cursor);
    if (found < 0) return 0;
    cursor = found + 1;
  }

  const NEG = Number.NEGATIVE_INFINITY;
  let prev = new Array<number>(n).fill(NEG);
  for (let j = 0; j < n; j += 1) {
    if (text[j] !== token[0]) continue;
    prev[j] =
      FUZZY_MATCH +
      boundaryBonus(text, j) * FUZZY_FIRST_MULTIPLIER -
      Math.min(j, 8);
  }

  for (let i = 1; i < m; i += 1) {
    const curr = new Array<number>(n).fill(NEG);
    const char = token[i];
    // bestGap 维护 max(prev[k] + k)，把间隔惩罚摊平成一次前缀最大值。
    let bestGap = NEG;
    for (let j = 0; j < n; j += 1) {
      const earlier = j - 2;
      if (earlier >= 0 && prev[earlier] !== NEG) {
        bestGap = Math.max(bestGap, prev[earlier] + earlier);
      }
      if (text[j] !== char) continue;
      let value = NEG;
      if (bestGap !== NEG) {
        // 与上一个匹配字符之间隔了至少一个字符：-3 起步，每多隔一个再 -1。
        value = bestGap + FUZZY_MATCH + boundaryBonus(text, j) - j - 1;
      }
      if (j > 0 && prev[j - 1] !== NEG) {
        value = Math.max(
          value,
          prev[j - 1] + FUZZY_MATCH + boundaryBonus(text, j) + FUZZY_CONSECUTIVE,
        );
      }
      curr[j] = value;
    }
    prev = curr;
  }

  let best = NEG;
  for (const value of prev) if (value > best) best = value;
  if (best === NEG) return 0;
  // 稀疏匹配（字符之间隔太远）视为无效，避免 abc 命中无关长名称。
  if (best < m * 9) return 0;
  return best;
}

/**
 * 判断两个串是否只差一次编辑（替换 / 增删一个字符 / 相邻换位）。
 * 用来兜住 chorme→chrome 这类字母顺序笔误。
 */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const longer = a.length >= b.length ? a : b;
  const shorter = a.length >= b.length ? b : a;
  if (longer.length - shorter.length > 1) return false;
  let index = 0;
  while (index < shorter.length && longer[index] === shorter[index]) index += 1;
  if (longer.length === shorter.length) {
    if (longer.slice(index + 1) === shorter.slice(index + 1)) return true;
    // 相邻两字符换位
    return (
      index + 1 < longer.length &&
      longer[index] === shorter[index + 1] &&
      longer[index + 1] === shorter[index] &&
      longer.slice(index + 2) === shorter.slice(index + 2)
    );
  }
  return longer.slice(index + 1) === shorter.slice(index);
}

/**
 * 模糊兜底层：常规匹配一个结果都没有时才会启用。
 * 覆盖漏字母（weixn）、字母换位（chorme）、缩写不完整（vscde）等情况，
 * 得分整体低于常规匹配，保证不抢正序结果的排名。
 */
export function fuzzyMatchScore(
  index: SearchIndex,
  tokens: string[],
  phrase: string,
): number | null {
  if (tokens.length === 0) return null;
  let total = 0;
  for (const token of tokens) {
    const cjk = HAN.test(token);
    // 拉丁短词模糊匹配噪声太大（not → Knot），至少 4 个字符才启用。
    if (token.length < (cjk ? 3 : 4)) return null;
    const candidates = cjk
      ? [index.name, index.nameCompact]
      : [
          index.name,
          index.nameCompact,
          index.namePinyin,
          index.namePinyinMixed,
          index.publisher,
          index.publisherPinyin,
          index.publisherPinyinMixed,
          ...index.pathSegments,
        ];
    let best = 0;
    for (const candidate of candidates) {
      if (candidate) best = Math.max(best, fuzzyScore(candidate, token));
    }
    if (best === 0 && !cjk && token.length >= 5) {
      // 子序列失败时再看一次编辑距离，处理字母换位与拼写笔误；
      // 只对 5 个字符以上的关键词启用，避免 files → file 这类单复数噪声。
      const words = [
        index.nameCompact,
        index.namePinyin,
        index.namePinyinMixed,
        ...index.nameWords,
        ...index.nameVariants,
        ...index.pathSegments,
      ];
      if (words.some((word) => word.length >= 5 && withinOneEdit(word, token))) {
        best = 520;
      }
    }
    if (best === 0) return null;
    total += best;
  }
  const eligiblePhrase = HAN.test(phrase) || phrase.includes(" ");
  const bonus = eligiblePhrase && index.name.includes(phrase) ? 180 : 0;
  return 240 + total + bonus;
}

interface TokenMatch {
  score: number;
  /** 是否命中名称、紧凑名、缩写、拼音等名称类字段。 */
  inName: boolean;
}

/**
 * 单个关键词的匹配得分明细；0 表示不匹配。
 * 拉丁词长度不足 3 时不做裸子串匹配（避免 mi 命中 terminal 这类误找），
 * 但保留前缀 / 词首 / 拼音首字母匹配。
 */
function scoreToken(index: SearchIndex, token: string): TokenMatch {
  if (!token) return { score: 0, inName: false };
  const cjk = HAN.test(token);
  const single = token.length === 1;
  const allowContains = cjk || token.length >= 3;
  let best = 0;
  let inName = false;
  const take = (score: number, nameField = false) => {
    if (score > best) {
      best = score;
      inName = nameField;
    }
  };

  // 名称：拉丁词只做词首 / 前缀匹配，中文允许包含匹配（「音乐」能命中「QQ音乐」）
  if (index.name === token) take(1000, true);
  else if (index.name.startsWith(token)) take(900, true);
  else if (index.nameWords.includes(token)) take(860, true);
  else if (index.nameWords.some((word) => word.startsWith(token))) take(820, true);
  else if (cjk && index.name.includes(token)) take(720, true);

  // 紧凑名（去空格）：visualstudio / qq音乐
  if (allowContains) {
    if (index.nameCompact === token) take(950, true);
    else if (index.nameCompact.startsWith(token)) take(880, true);
    else if (cjk && index.nameCompact.includes(token)) take(700, true);
    if (index.nameAbbr === token) take(640, true);
    else if (!single && index.nameAbbr.startsWith(token)) take(600, true);
  }

  // 词首缩写 + 完整单词：vscode / vstudio / 7zip（精确或前缀，误命中风险低）
  if (!cjk && !single) {
    if (index.nameVariants.includes(token)) take(760, true);
    else if (index.nameVariants.some((variant) => variant.startsWith(token))) take(660, true);
  }

  // 拼音：输入 xiaomi / xm / weixin 也能命中中文名称
  if (!cjk && !single) {
    if (index.namePinyin === token) take(780, true);
    else if (index.namePinyin.startsWith(token)) take(720, true);
    else if (allowContains && index.namePinyin.includes(token)) take(620, true);
    if (index.nameInitials === token) take(640, true);
    else if (index.nameInitials.startsWith(token)) take(590, true);
    // 混合拼音：qqyinyue / weixinwechat，中英混排名称也能整串命中
    if (index.namePinyinMixed) {
      if (index.namePinyinMixed === token) take(770, true);
      else if (index.namePinyinMixed.startsWith(token)) take(710, true);
      else if (allowContains && index.namePinyinMixed.includes(token)) take(610, true);
    }
    // 2 个字符的拉丁词不做发布者拼音的子串匹配（in → jinshan 这类误命中）
    take(exactPrefixContains(index.publisherPinyin, token, 540, 500, allowContains ? 460 : 0));
    if (index.publisherPinyinMixed) {
      take(
        exactPrefixContains(
          index.publisherPinyinMixed,
          token,
          520,
          480,
          allowContains ? 440 : 0,
        ),
      );
    }
    // 发布者首字母：腾讯 → tx（只做精确 / 3 字符以上前缀，避免短词乱入）
    if (index.publisherInitials === token) take(500);
    else if (token.length >= 3 && index.publisherInitials.startsWith(token)) take(450);
  }

  // 发布者
  if (index.publisher === token) take(540);
  else if (index.publisher.startsWith(token)) take(470);
  else if (allowContains) take(exactPrefixContains(index.publisher, token, 0, 0, 400));

  // 分类
  if (index.category === token) take(320);
  else if (allowContains && index.category.includes(token)) take(250);

  // 版本号
  if (index.version === token) take(230);
  else if (!single && index.version.startsWith(token)) take(210);

  // 安装目录 / 快捷方式路径（MiConnect 这类主程序名通常只出现在路径里）；
  // 通用目录名已在建索引时剔除，避免 program / files 这类词命中全部应用。
  if (!cjk) {
    for (const segment of index.pathSegments) {
      if (segment === token) take(430);
      else if (!single && segment.startsWith(token)) take(390);
      else if (allowContains && segment.includes(token)) take(340);
    }
  }

  return { score: best, inName };
}

/**
 * 单个关键词的匹配得分；0 表示不匹配。
 */
export function tokenScore(index: SearchIndex, token: string): number {
  return scoreToken(index, token).score;
}

/**
 * 所有关键词都要命中（AND），返回总分；任一关键词无匹配返回 null。
 * 多关键词还加入名称覆盖、顺序命中与整串短语加分：
 * 全部关键词命中名称/拼音 > 部分命中名称、其余落在发布者或路径；
 * 保证「小米互联」排在「小米」系列前面，「Visual Studio Code」排在仅路径命中的应用前面。
 */
export function matchScore(
  index: SearchIndex,
  tokens: string[],
  phrase: string,
): number | null {
  if (tokens.length === 0) return null;
  let total = 0;
  let nameHits = 0;
  for (const token of tokens) {
    const detail = scoreToken(index, token);
    if (detail.score <= 0) return null;
    total += detail.score;
    if (detail.inName) nameHits += 1;
  }

  if (tokens.length > 1) {
    if (nameHits === tokens.length) total += 48 + tokens.length * 8;
    const haystacks = [
      index.name,
      index.nameCompact,
      index.namePinyin,
      index.namePinyinMixed,
      `${index.name} ${index.publisher}`,
    ];
    const ordered = haystacks.some((haystack) => {
      let cursor = 0;
      for (const token of tokens) {
        const pos = haystack.indexOf(token, cursor);
        if (pos < 0) return false;
        cursor = pos + token.length;
      }
      return true;
    });
    if (ordered) total += 28;
  }

  // 中文短词或多关键词整串连续命中才加权，避免 "mi" 这类短拉丁串误给所有含该串的名称加分。
  const phraseEligible = HAN.test(phrase) || phrase.includes(" ");
  if (phraseEligible && phrase.length > 1) {
    const phraseInName = [
      index.name,
      index.nameCompact,
      index.namePinyin,
      index.namePinyinMixed,
    ].some((value) => value.includes(phrase));
    if (phraseInName) total += 180;
  }
  return total;
}
