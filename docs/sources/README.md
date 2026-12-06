# 采集源清单（2026-12-06 实测）

本目录是 LibreTV 点播源的实测交付物。全部源均为苹果 CMS V10 / MacCMS10 标准采集接口，可直接用于 LibreTV 的点播源。

| 文件 | 用途 |
| --- | --- |
| `libretv-sources-2026-12-06.json` | 完整清单，LibreTV-SourceList 订阅格式，31 个源（23 正常 + 8 成人标记），「设置 → 源管理 → 数据源订阅」填入托管地址即可导入 |
| `default-sources.txt` | 单行 JSON，直接作为 `DEFAULT_SOURCES` 环境变量下发核心 12 个源 |
| `tools/harvest-and-verify.mjs` | 收割 + 实测 + 结构化度量流水线（可重跑） |
| `tools/verify-deliverable.mjs` | 交付物独立复核（结构 / 存活 / 一致性，退出码即结论） |
| `tools/pool.json` | 78 条候选池（去重后），流水线输入 |
| `tools/out/final-sources.json` | 全量实测明细（每源分类桶、海外片库量、耗时、镜像域名） |
| `tools/out/report.md` | 机器生成的人读报告 |
| `tools/out/verify-result.json` | 复核逐条结果 |

## 一、这版清单解决什么问题

上一版（version 2，39 条）只判「能搜到东西」，没有区分片库结构。结果是一堆标着「海外剧」的分类里其实只有国产剧，用户搜「权力的游戏」拿到的是一堆无关条目。

这一版把判定从「能搜到」升级成「搜到什么」，对每个源量了 11 个分类桶的真实条目数，并单独算出**海外片库量**：

```
海外片库量 = 欧美剧 + 日韩剧 + 港台剧 + 欧美电影 + 日韩电影 + 海外综艺 + 海外动漫
```

23 个正常源的海外片库量合计 **305,536 条**，最高 33,156（巨量资源），最低 1,059（建安资源）。

## 二、实测口径

每个源按下面四步量，全部是 `{api}?ac=...` 的 GET 请求，没有任何私有接口：

| 步骤 | 请求 | 判定 |
| --- | --- | --- |
| 存活 | `?ac=list` | `code === 1` 或 `class` 数组非空 |
| 中文检索 | `?ac=videolist&wd=庆余年` | `code === 1` 且 `list` 非空且首条 `vod_play_url` 含 `http` |
| 欧美检索 | `?ac=videolist&wd=权力的游戏` | 同上 |
| 日韩检索 | `?ac=videolist&wd=请回答1988` | 同上 |
| 片库量 | `?ac=videolist&t=<type_id>&pg=1` | 读 `total` 字段 |

分类桶只做显式名称映射，不做模糊猜测：

| 桶 | 匹配的分类名 |
| --- | --- |
| 欧美剧 | 欧美剧 / 美剧 / 美国剧 |
| 日韩剧 | 韩剧 / 韩国剧 / 日剧 / 日本剧 / 日韩剧 / 马泰剧 / 泰剧 / 泰国剧 / 东南亚剧 |
| 港台剧 | 香港剧 / 台湾剧 / 港台剧 / 港澳剧 |
| 欧美电影 | 欧美片 / 欧美电影 |
| 日韩电影 | 日韩片 / 日韩电影 |
| 海外综艺 | 欧美综艺 / 日韩综艺 / 港台综艺 / 香港综艺 / 台湾综艺 / 韩国综艺 / 日本综艺 |
| 海外动漫 | 海外动漫 / 欧美动漫 / 日本动漫 / 日韩动漫 / 韩国动漫 / 港台动漫 |
| 动漫 | 动漫 / 动画片 / 动画 / 动漫片 / 中国动漫 / 国产动漫 / 动画电影 |
| 短剧 | 短剧* / AI漫剧 / 漫剧 / AI短剧 |
| 综艺 | 综艺 / 综艺片 / 大陆综艺 |
| 体育 | 体育* / 足球 / 篮球 / 网球 / 台球 / 斯诺克 / 其他赛事 |
| 纪录 | 纪录* / 记录片 |

**关于「欧美电影」「日韩电影」恒为 0**：MacCMS 的电影分区普遍按**类型**切（动作片 / 喜剧片 / 科幻片…），地区维度只出现在剧集、动漫、综艺上。这不是采集失败，是数据本身的结构。想看欧美电影走「电影 → 动作片/科幻片」这类分类，或直接按片名搜。

## 三、核心 12 个默认源

`default-sources.txt` 的内容就是这 12 条，筛选条件：正常源 + 海外片库 >= 500 + 单次往返 <= 2.5s + 品牌唯一。

| 名称 | API 地址 | 分类数 | 海外片库 | 复核耗时 |
| --- | --- | ---: | ---: | ---: |
| 巨量资源 | https://api.juliang.live/api/provide/vod | 72 | 33156 | 2487ms |
| 暴风资源 | https://bfzy2.tv/api.php/provide/vod | 48 | 23895 | 2163ms |
| 量子资源 | https://cj.lziapi.com/api.php/provide/vod | 40 | 21336 | 6909ms |
| 非凡资源 | http://ffzy1.tv/api.php/provide/vod | 31 | 21004 | 9782ms |
| 电影天堂资源 | https://caiji.dyttzyapi.com/api.php/provide/vod | 32 | 19515 | 2469ms |
| 魔都资源 | https://www.mdzyapi.com/api.php/provide/vod | 42 | 16823 | 2436ms |
| 无尽资源 | https://api.wujinapi.com/api.php/provide/vod | 63 | 14036 | 4643ms |
| 最大资源 | http://zuidazy.me/api.php/provide/vod | 59 | 13621 | 1458ms |
| 金鹰资源 | https://jyzyapi.com/provide/vod | 44 | 12237 | 1837ms |
| 素博资源 | https://subocaiji.com/api.php/provide/vod | 44 | 12222 | 9593ms |
| 新浪采集 | https://api.xinlangapi.com/xinlangapi.php/provide/vod | 48 | 12209 | 14250ms |
| 极速资源 | https://jszyapi.com/api.php/provide/vod | 48 | 12169 | 2776ms |

> 复核耗时是**冷启动单次**往返（含 TLS 握手 + 3 次重试预算），比热连接高。上表按海外片库量排序，不按耗时排序——耗时在同一站点不同时段波动可达 5 倍，不适合作为唯一排序键。

## 四、其余 11 个正常源

| 名称 | API 地址 | 海外片库 | 欧美剧 / 日韩剧 / 港台剧 / 海外动漫 / 海外综艺 | 镜像数 |
| --- | --- | ---: | --- | ---: |
| 优质资源 | https://api.1080zyku.com/inc/api_mac10.php | 17720 | 5283 / 4241 / 2467 / 4681 / 1048 | 2 |
| ikun | https://ikunzyapi.com/api.php/provide/vod | 17208 | 6103 / 4815 / 1205 / 3732 / 1353 | 0 |
| 红牛资源 | https://www.hongniuzy2.com/api.php/provide/vod | 11928 | 4281 / 3094 / 845 / 3010 / 698 | 1 |
| 如意资源 | https://cj.rycjapi.com/api.php/provide/vod | 11108 | 2487 / 3164 / 520 / 3784 / 1153 | 0 |
| 秒播资源 | https://api.zeqaht.com/api.php/provide/vod | 9778 | 3332 / 1721 / 728 / 3033 / 964 | 0 |
| 蜜源资源 | https://iqiyizyapi.com/api.php/provide/vod | 8440 | 2739 / 2193 / 449 / 2448 / 611 | 0 |
| U酷88 | https://api.ukuapi88.com/api.php/provide/vod | 5713 | 2634 / 2696 / 383 / 0 / 0 | 1 |
| 360采集 | https://360zy.com/api.php/provide/vod | 4147 | 968 / 1127 / 274 / 1511 / 267 | 0 |
| 麒麟影音 | https://www.qlys.cc/api.php/provide/vod | 3504 | 1335 / 1848 / 321 / 0 / 0 | 0 |
| 猫眼资源 | https://api.maoyanapi.top/api.php/provide/vod | 2708 | 858 / 678 / 207 / 895 / 70 | 0 |
| 建安资源 | http://154.219.117.232:9981/jacloudapi.php/provide/vod | 1059 | 370 / 150 / 539 / 0 / 0 | 0 |

## 五、成人标记源（受「成人内容过滤」开关控制）

这 8 个源的主分类列表过半是成人分类，已打 `isAdult: true`。LibreTV 开启「成人内容过滤」时跳过，关闭时正常参与搜索。

| 名称 | API 地址 | 分类数 | 复核耗时 |
| --- | --- | ---: | ---: |
| 辣椒资源 | http://apilj.com/api.php/provide/vod | 30 | 4628ms |
| 鲨鱼资源 | https://shayuapi.com/api.php/provide/vod | 22 | 2613ms |
| 155资源 | https://155api.com/api.php/provide/vod | 24 | 2332ms |
| 蕃茄资源 | https://fqzy.me/api.php/provide/vod | 30 | 4212ms |
| 精品资源 | https://www.jingpinx.com/api.php/provide/vod | 29 | 6521ms |
| lsb资源 | https://apilsbzy1.com/api.php/provide/vod | 25 | 3250ms |
| 滴滴资源 | https://api.ddapi.cc/api.php/provide/vod | 28 | 15731ms |
| 乐播资源 | https://lbapi9.com/api.php/provide/vod | 17 | 8553ms |

## 六、三种使用方式

### 1. 订阅导入（推荐）

把 `libretv-sources-2026-12-06.json` 托管到任意公开 URL（Gist、对象存储、静态托管均可），在「设置 → 源管理 → 数据源订阅」填入该地址，点「订阅」一次导入全部 31 个源，之后可一键同步。点播源会自动勾选；开启成人过滤时跳过 `isAdult` 标记的源。

`mirrors` 字段是同一片库的备用域名，LibreTV 订阅解析器会忽略它（只读 `name` / `url` / `detail` / `isAdult`），保留它是给运维手工换域名用。

### 2. 环境变量预置

把 `default-sources.txt` 的内容整行作为 `DEFAULT_SOURCES` 写入 `.env`（或部署平台环境变量），所有用户开箱即搜：

```
DEFAULT_SOURCES=[{"name":"巨量资源","url":"https://api.juliang.live/api/provide/vod"},...]
```

单行 890 字节，远低于常见平台 4KB 的单变量上限。完整 31 个源整份塞进去约 4.0KB，也放得下。

### 3. 手动添加

「设置 → 源管理 → 点播源 → + 添加 API」，名称与 API 地址照抄上表。

## 七、复现与复核

两个脚本都是纯 Node（>= 20，用到内置 fetch 与 `AbortSignal.timeout`），无第三方依赖。

```bash
# 1. 重跑实测（读 tools/pool.json，结果写 tools/out/）
node docs/sources/tools/harvest-and-verify.mjs

# 2. 忽略缓存全量重抓
node docs/sources/tools/harvest-and-verify.mjs --no-cache --concurrency 8 --timeout 20000

# 3. 用新池子
node docs/sources/tools/harvest-and-verify.mjs --pool path/to/new-pool.json

# 4. 直接把结果写回三份交付物
node docs/sources/tools/harvest-and-verify.mjs --write

# 5. 独立复核交付物（结构 + 存活 + 一致性），退出码 0 = 全过
node docs/sources/tools/verify-deliverable.mjs

# 6. 单测守住格式不回退
npx vitest run --config tests/vitest.config.ts tests/source-list-deliverable.test.ts
```

`harvest-and-verify.mjs` 的三级判定细节：

- **域名级去重**：同一 host 多路径只留一条，评分 = `https`(1e6) + 标准路径(5e5) + 海外片库量 − 延迟；
- **品牌级归并**：镜像站判定要求**分类集合 Jaccard >= 0.90** 且（**首页片名 Jaccard >= 0.90** 或 **片库总量相差 <= 1% 且分类数相同**）。这个阈值是实测标定的——真镜像站片名 Jaccard 是 1.00，不同品牌共用片源模板的站最高只到 0.90；
- **成人判定**：成人词命中 >= 3 且（占比 >= 25% 或正常分类信号 <= 2），或成人词占比 >= 50%。两把尺子同时看，避免「正常站带一个伦理片分类」被误杀。

## 八、已知边界

1. **分类名不统一**：同样是韩剧，有的站叫「韩剧」，有的叫「韩国剧」，有的并进「日韩剧」，还有的塞进「海外剧」。映射表已覆盖主流命名，遇到新命名要补 `BUCKETS`。
2. **`total` 字段可能虚高**：部分站把已下架条目也算进 `total`。桶值用于**排序**和**粗筛**，不是精确片库计数。
3. **`?ac=list` 首页 20 条**：品牌指纹只采样首页 20 条片名，遇到首页轮播位差异大的站会漏判镜像（会多留一条，不会少留）。
4. **IP 直连源**：`建安资源` 用裸 IP + 非标准端口（`154.219.117.232:9981`）。LibreTV 的 SSRF 校验针对内网/回环/链路本地地址，公网 IP 可正常通过；但这类源最容易失效，建议排在列表末尾。
5. **时效**：采集站域名与线路变动频繁，本清单是 2026-12-06 的快照。

## 九、维护

```bash
# 每周跑一次，对比差异
node docs/sources/tools/harvest-and-verify.mjs --no-cache
node docs/sources/tools/verify-deliverable.mjs
```

站点自带健康度机制：连续 2 次失败自动暂停参与搜索，30 分钟 / 24 小时 / 长期三档阶梯停用，成功一次自动降级恢复。所以清单里的源即使临时挂掉也不会污染搜索结果，恢复后自动回来。

需要外部持续更新时可叠加订阅 `https://raw.githubusercontent.com/erxuw196/libretv-sources/main/libretv-sources.json`（每日自动实测），与本清单互补。
