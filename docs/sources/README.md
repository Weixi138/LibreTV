# 采集源清单（2026-12-06 实测）

本目录是 LibreTV 点播源的实测交付物。全部源均为苹果 CMS V10 / MacCMS10 标准采集接口，可直接用于 LibreTV 的点播源。

**成人源一律不进交付物**：判定为成人站的源在流水线里被硬剔除，只落在 `tools/out/adult-dropped.json` 供审计，不会出现在订阅清单、`DEFAULT_SOURCES` 或任何交付文件里。

| 文件 | 用途 |
| --- | --- |
| `libretv-sources-2026-12-06.json` | 完整清单，LibreTV-SourceList 订阅格式，**27 个源，0 个成人源**。「设置 → 源管理 → 数据源订阅」填入托管地址即可导入 |
| `default-sources.txt` | 单行 JSON，直接作为 `DEFAULT_SOURCES` 环境变量下发核心 12 个源 |
| `tools/harvest-and-verify.mjs` | 收割 + 实测 + 结构化度量流水线（可重跑） |
| `tools/verify-deliverable.mjs` | 交付物独立复核（结构 / 存活 / 一致性 / 成人源回流，退出码即结论） |
| `tools/pool.json` | 80 条候选池（去重后 78 条），流水线输入 |
| `tools/out/final-sources.json` | 交付源的实测明细（分类桶、海外片库量、耗时、镜像域名） |
| `tools/out/adult-dropped.json` | **被剔除的 8 个成人源**，仅审计用，不参与交付 |
| `tools/out/report.md` | 机器生成的人读报告（含剔除名单与不可用名单） |
| `tools/out/verify-result.json` | 复核逐条结果 |

## 一、这一版的口径

判定从「能搜到」升级成「搜到什么」：对每个源量了 11 个分类桶的真实条目数，并单独算**海外片库量**：

```
海外片库量 = 欧美剧 + 日韩剧 + 港台剧 + 欧美电影 + 日韩电影 + 海外综艺 + 海外动漫
```

27 个交付源的海外片库量合计 **359,675 条**，最高 33,155（巨量资源），最低 1,059（建安资源）。

候选 78 条 → 存活 60 条 → 域名级 + 品牌级两级去重后 35 条 → 剔除 8 个成人源 → **交付 27 条**，18 条不可用。

## 二、实测口径

每个源按下面几步量，全部是 `{api}?ac=...` 的 GET 请求，没有任何私有接口：

| 步骤 | 请求 | 判定 |
| --- | --- | --- |
| 存活 | `?ac=list` | `code === 1` 或 `class` 数组非空 |
| 中文检索 | `?ac=videolist&wd=庆余年` | `code === 1` 且 `list` 非空且首条 `vod_play_url` 含 `http` |
| 欧美检索 | `?ac=videolist&wd=权力的游戏` | 同上 |
| 日韩检索 | `?ac=videolist&wd=请回答1988` | 同上 |
| 片库量 | `?ac=videolist&t=<type_id>&pg=1` | 读 `total` 字段 |
| 品牌指纹 | `?ac=detail&pg=1..2` | 取 `vod_id` 集合、片名集合、封面 CDN 主机 |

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

## 三、成人源剔除规则

两个条件同时满足才判为成人站，避免「正常站带一个伦理片分类」被误杀：

1. 成人词命中 >= 3 个分类；
2. 且（成人词占比 >= 25% **或** 正常影视分类信号 <= 2 个）。

或者成人词占比直接 >= 50%。

成人词表（与 LibreTV 前端 `ADULT_KEYWORDS` 同一套语义，另补了站名类词）：

```
无码 有码 偷拍 自拍 嫖妓 学生妹 黑料 监控 网红 破处 人兽 口交 母狗 媚黑 重口
探花 约炮 绿帽 东京热 一本道 FC2 素人 会所 技师 流出 三级 伦理 情色 麻豆
人妻 萝莉 群交 巨乳 乱伦 女优 调教 成人 AV 换脸
```

本轮命中 8 个，全部剔除，明细见 `tools/out/adult-dropped.json`（下表只列名称与占比，不列接口地址）：

| 名称 | 分类数 | 成人分类占比 |
| --- | ---: | ---: |
| 辣椒资源 | 30 | 0.30 |
| 鲨鱼资源 | 22 | 0.45 |
| 155资源 | 24 | 0.67 |
| 蕃茄资源 | 30 | 0.53 |
| 精品资源 | 29 | 0.48 |
| 玉兔资源 | 25 | 0.52 |
| 滴滴资源 | 28 | 0.29 |
| 乐播资源 | 17 | 0.59 |

剔除是**硬剔除**：`final-sources.json` 里已无这些条目，交付 JSON 的 `isAdult` 字段恒为缺失，`verify-deliverable.mjs` 会逐条比对 `adult-dropped.json` 的 host 是否回流，回流即 `FAIL`。

正常综合站里带 `伦理片` / `港台三级` 这类分区的（如无尽资源、最大资源）**不算成人站**，仍然交付——它们的主分类是国产剧/电影/综艺，这类分区由 LibreTV 前端的「成人内容过滤」开关在分类层过滤。

## 四、核心 12 个默认源

`default-sources.txt` 的内容就是这 12 条，筛选条件：交付源 + 海外片库 >= 500 + 采集时 `?ac=list` 单请求往返 <= 2.5s + 品牌唯一，按海外片库降序取前 12。

| 名称 | API 地址 | 分类数 | 海外片库 | 复核耗时 |
| --- | --- | ---: | ---: | ---: |
| 巨量资源 | https://api.juliang.live/api/provide/vod | 72 | 33155 | 6194ms |
| 电影天堂资源 | https://caiji.dyttzyapi.com/api.php/provide/vod | 32 | 19515 | 3293ms |
| 优质资源·1080zyku | https://api.1080zyku.com/inc/api_mac10.php | 62 | 17720 | 9221ms |
| 无尽资源 | https://api.wujinapi.com/api.php/provide/vod | 63 | 14037 | 4246ms |
| 金鹰资源·jyzyapi | https://jyzyapi.com/provide/vod | 44 | 12237 | 1197ms |
| 金鹰资源·jinyingzy | https://jinyingzy.com/api.php/provide/vod | 44 | 12237 | 8615ms |
| 虎牙资源 | https://www.huyaapi.com/api.php/provide/vod | 44 | 12225 | 16469ms |
| 速播资源 | https://subocj.com/api.php/provide/vod | 44 | 12222 | 8900ms |
| 豪华资源 | https://hhzyapi.com/api.php/provide/vod | 48 | 12221 | 15907ms |
| 360采集 | https://360zy.com/api.php/provide/vod | 51 | 4147 | 3314ms |
| 麒麟影音 | https://www.qlys.cc/api.php/provide/vod | 24 | 3504 | 5816ms |
| 猫眼资源 | https://api.maoyanapi.top/api.php/provide/vod | 53 | 2708 | 3857ms |

> 「复核耗时」是 `verify-deliverable.mjs` 的**冷启动单次**往返（含 TLS 握手 + 最多 5 次退避重试的预算），数值直接取自当次 `tools/out/verify-result.json`。采集站线路抖动大，同一源在不同时段可差 5 倍，耗时只作参考，不作为排序键。

## 五、其余 15 个交付源

| 名称 | API 地址 | 海外片库 | 欧美剧 / 日韩剧 / 港台剧 / 海外动漫 / 海外综艺 | 镜像数 |
| --- | --- | ---: | --- | ---: |
| 暴风资源 | https://bfzy2.tv/api.php/provide/vod | 23895 | 6784 / 4307 / 3317 / 7746 / 1741 | 1 |
| 量子资源 | https://cj.lziapi.com/api.php/provide/vod | 21336 | 5936 / 4710 / 2704 / 5410 / 2576 | 0 |
| 非凡资源 | https://cj.ffzyapi.com/api.php/provide/vod | 21004 | 5492 / 4015 / 2731 / 7137 / 1629 | 1 |
| 优质资源·yyzytv | https://api.yyzy-tv.vip/inc/apijson.php | 17720 | 5283 / 4241 / 2467 / 4681 / 1048 | 1 |
| ikun | https://ikunzyapi.com/api.php/provide/vod | 17208 | 6103 / 4815 / 1205 / 3732 / 1353 | 0 |
| 魔都资源 | https://www.mdzyapi.com/api.php/provide/vod | 16823 | 5473 / 4269 / 1049 / 5194 / 838 | 1 |
| 最大资源 | https://api.zuidapi.com/api.php/provide/vod | 13621 | 3662 / 3605 / 0 / 5681 / 673 | 1 |
| 极速资源 | https://jszyapi.com/api.php/provide/vod | 12169 | 4273 / 3083 / 821 / 3021 / 971 | 0 |
| 光速资源 | https://api.guangsuapi.com/api.php/provide/vod | 11944 | 4286 / 3104 / 846 / 3010 / 698 | 0 |
| 红牛资源 | https://www.hongniuzy2.com/api.php/provide/vod | 11928 | 4281 / 3094 / 845 / 3010 / 698 | 1 |
| 如意资源 | https://cj.rycjapi.com/api.php/provide/vod | 11108 | 2487 / 3164 / 520 / 3784 / 1153 | 0 |
| 秒播资源 | https://api.zeqaht.com/api.php/provide/vod | 9779 | 3332 / 1721 / 728 / 3034 / 964 | 0 |
| 蜜源资源 | https://iqiyizyapi.com/api.php/provide/vod | 8440 | 2739 / 2193 / 449 / 2448 / 611 | 0 |
| 尤酷资源 | https://api.ukuapi.com/api.php/provide/vod | 5713 | 2634 / 2696 / 383 / 0 / 0 | 1 |
| 建安资源 | http://154.219.117.232:9981/jacloudapi.php/provide/vod | 1059 | 370 / 150 / 539 / 0 / 0 | 0 |

## 六、三种使用方式

### 1. 订阅导入（推荐）

把 `libretv-sources-2026-12-06.json` 托管到任意公开 URL（Gist、对象存储、静态托管均可），在「设置 → 源管理 → 数据源订阅」填入该地址，点「订阅」一次导入全部 27 个源，之后可一键同步。

`mirrors` 字段是同一片库的备用域名，LibreTV 订阅解析器会忽略它（只读 `name` / `url` / `detail` / `isAdult`），保留它是给运维手工换域名用。

### 2. 环境变量预置

把 `default-sources.txt` 的内容整行作为 `DEFAULT_SOURCES` 写入 `.env`（或部署平台环境变量），所有用户开箱即搜：

```
DEFAULT_SOURCES=[{"name":"巨量资源","url":"https://api.juliang.live/api/provide/vod"},...]
```

单行 916 字节，远低于常见平台 4KB 的单变量上限。完整 27 个源整份塞进去约 4.7KB，超过 4KB 就改用订阅方式。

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

# 4. 直接把结果写回三份交付物（成人源仍然剔除）
node docs/sources/tools/harvest-and-verify.mjs --write

# 5. 独立复核交付物（结构 + 存活 + 一致性 + 成人源回流），退出码 0 = 全过
node docs/sources/tools/verify-deliverable.mjs

# 6. 单测守住格式与剔除规则不回退
npx vitest run --config tests/vitest.config.ts tests/source-list-deliverable.test.ts
```

`--keep-adult` 只在审计对照时用（把成人源留在 `final-sources.json` 里做比对），**不要**配合 `--write` 使用。

`harvest-and-verify.mjs` 的三级判定细节：

- **域名级去重**：同一 host 多路径只留一条，评分 = `https`(4) + 标准路径(2) + 含 `//www.`(1)，同分比路径长度与字母序（确定性挑选，不看延迟——否则每次重跑都换镜像域名，清单天天变）；
- **品牌级归并**：判据是**同封面 CDN 主机** 且（**`vod_id` Jaccard >= 0.75** 或 **片名 Jaccard >= 0.90**）；封面主机不同时只认 `id` Jaccard >= 0.95（兜住换图床的老镜像）；
- **成人判定**：见第三节。

品牌归并的实测标定（本轮 27 个交付源全量采样）：

- 封面 CDN 是最强品牌信号：巨量 `empimage.slcache.com`、暴风 `p.bfp261112.com`、量子 `p.lzp261118.com`、非凡 `pic.feifeixiang.com`、红牛 `hongniuzyimage.com`、魔都 `www.mdzypic.com`、最大 `ok.zuidapic.com`、金鹰 `image.jinyingimage.com`；
- 同品牌不同端点 `vod_id` 可能完全不同（优质资源的 `yyzytv` 与 `1080zyku` 两个端点 id 空间不同、片名 100% 一致，图床同为 `pic3.yzzyimg.online`）；
- 不同品牌共享图床的反例：电影天堂与麒麟影音都用 `img.dytt-tupian.com`，`id` Jaccard = 0，确属两家，未合并；
- 片名 Jaccard 高达 1.00 但图床不同的（金鹰·jinyingzy / 速播 / 豪华 / 极速 / 光速 / 红牛 这组），说明它们共用同一套采集模板与片单，但属不同运营方，按图床规则保持独立——这也是为什么清单里有 6 条海外片库量都在 12,000 上下的源。

## 八、已知边界

1. **分类名不统一**：同样是韩剧，有的站叫「韩剧」，有的叫「韩国剧」，有的并进「日韩剧」，还有的塞进「海外剧」。映射表已覆盖主流命名，遇到新命名要补 `BUCKETS`。
2. **`total` 字段可能虚高**：部分站把已下架条目也算进 `total`。桶值用于**排序**和**粗筛**，不是精确片库计数。
3. **线路抖动**：采集站常用廉价线路，`ECONNRESET` / TLS 握手超时是常态而非死亡信号。`verify-deliverable.mjs` 给每条 5 次退避重试，仍失败才判死；`harvest-and-verify.mjs` 默认 2 次，可用 `--attempts 4` 提高。
4. **IP 直连源**：`建安资源` 用裸 IP + 非标准端口（`154.219.117.232:9981`）。LibreTV 的 SSRF 校验针对内网/回环/链路本地地址，公网 IP 可正常通过；但这类源最容易失效，建议排在列表末尾。
5. **时效**：采集站域名与线路变动频繁，本清单是 2026-12-06 的快照。

## 九、维护

```bash
# 每周跑一次，对比差异
node docs/sources/tools/harvest-and-verify.mjs --no-cache --write
node docs/sources/tools/verify-deliverable.mjs
```

站点自带健康度机制：连续 2 次失败自动暂停参与搜索，30 分钟 / 24 小时 / 长期三档阶梯停用，成功一次自动降级恢复。所以清单里的源即使临时挂掉也不会污染搜索结果，恢复后自动回来。
