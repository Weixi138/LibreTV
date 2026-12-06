# 采集源清单（2026-12-06 实测）

本目录下两份文件均为苹果 CMS V10 标准采集接口（`{api}?ac=videolist&wd=关键词`），可直接用于 LibreTV 的点播源。

| 文件 | 用途 |
| --- | --- |
| `libretv-sources-2026-12-06.json` | 完整清单，LibreTV-SourceList 订阅格式，39 个源（含 6 个成人标记源），设置 → 源管理 → 数据源订阅填入托管地址即可导入 |
| `default-sources.txt` | 单行 JSON，直接作为 `DEFAULT_SOURCES` 环境变量下发核心 12 个综合大站 |

## 实测方式

- 采集池：139 条上游采集列表 + 57 条自动实测订阅清单，归一化去重后 114 个候选；
- 第一轮：并发 16、超时 9 秒，标准为返回 `code=1`、`list` 非空、首条带 `vod_play_url` 播放地址；
- 第二轮：失败项低并发（5）、超时 15 秒、补 Referer、放宽 TLS 复测，救回 16 个；
- 第三轮：按域名去重后每源连测 3 次，至少 2 次通过才算稳定，最终 46 个通过；
- 品牌归并（非凡 5 个镜像域名、暴风/最大/速播/优质/金鹰/魔都/红牛各有镜像只保留最快一个，大站额外保留 1 个备用镜像），最终 39 条。

关键词使用「庆余年」，覆盖电影、剧集、综艺、动漫的搜索入口。各源平均耗时 356ms 到 2200ms。

## 三种使用方式

### 1. 订阅导入（推荐）

把 `libretv-sources-2026-12-06.json` 托管到任意公开 URL（Gist、对象存储、静态托管均可），在「设置 → 源管理 → 数据源订阅」填入该地址，点「订阅」一次导入全部 39 个源，之后可一键同步。点播源会自动勾选；开启成人过滤时跳过 `isAdult` 标记的源。

### 2. 环境变量预置

把 `default-sources.txt` 的内容整行作为 `DEFAULT_SOURCES` 写入 `.env`（或部署平台环境变量），所有用户开箱即搜：

```
DEFAULT_SOURCES=[{"name":"虎牙资源","url":"https://www.huyaapi.com/api.php/provide/vod"},...]
```

完整 39 个源同样可以整份塞进 `DEFAULT_SOURCES`，单行约 4KB，注意部分平台的单变量长度限制。

### 3. 手动添加

「设置 → 源管理 → 点播源 → + 添加 API」，名称与 API 地址照抄下表。

## 核心 12 个综合大站（默认启用）

| 名称 | API 地址 | 平均耗时 |
| --- | --- | --- |
| 虎牙资源 | https://www.huyaapi.com/api.php/provide/vod | 356ms |
| 速播资源 | https://subocj.com/api.php/provide/vod | 459ms |
| 非凡资源 | http://ffzy1.tv/api.php/provide/vod | 531ms |
| 电影天堂 | http://caiji.dyttzyapi.com/api.php/provide/vod | 552ms |
| 极速资源 | https://jszyapi.com/api.php/provide/vod | 567ms |
| 豪华资源 | https://hhzyapi.com/api.php/provide/vod | 602ms |
| 暴风资源 | https://bfzyapi.com/api.php/provide/vod | 609ms |
| 金鹰资源 | https://jyzyapi.com/provide/vod | 693ms |
| 魔都资源 | https://www.mdzyapi.com/api.php/provide/vod | 723ms |
| 无尽资源 | https://api.wujinapi.com/api.php/provide/vod | 768ms |
| 光速资源 | https://api.guangsuapi.com/api.php/provide/vod | 814ms |
| 量子资源 | https://cj.lziapi.com/api.php/provide/vod/from/lzm3u8 | 1221ms |

## 其余可用源

| 名称 | API 地址 | 平均耗时 |
| --- | --- | --- |
| U酷88资源 | https://api.ukuapi88.com/api.php/provide/vod | 518ms |
| 猫眼资源 | https://api.maoyanapi.top/api.php/provide/vod | 618ms |
| 非凡资源（镜像） | http://ffzy5.tv/api.php/provide/vod | 635ms |
| 建安采集 | http://154.219.117.232:9981/jacloudapi.php/provide/vod | 643ms |
| 魔都动漫 | https://caiji.moduapi.cc/api.php/provide/vod | 669ms |
| 最大资源 | https://api.zuidapi.com/api.php/provide/vod | 669ms |
| 暴风资源（镜像） | https://bfzy2.tv/api.php/provide/vod | 684ms |
| 最大资源（镜像） | http://zuidazy.me/api.php/provide/vod | 700ms |
| 新浪资源 | http://api.xinlangapi.com/xinlangapi.php/provide/vod | 734ms |
| 优质资源 | https://api.1080zyku.com/inc/api_mac10.php | 743ms |
| 红牛资源 | https://www.hongniuzy2.com/api.php/provide/vod | 847ms |
| 360资源 | https://360zy.com/api.php/provide/vod | 905ms |
| 如意资源 | http://cj.rycjapi.com/api.php/provide/vod | 1009ms |
| IKUN资源 | https://ikunzyapi.com/api.php/provide/vod | 1120ms |
| 创享资源 | https://ys.cxkjg.cn/api/provide/vod | 1177ms |
| 优质资源（镜像） | https://api.yyzy-tv.vip/inc/apijson.php | 1191ms |
| 巨量资源 | https://api.juliang.live/api/provide/vod | 1335ms |
| 麒麟影音 | https://www.qlys.cc/api.php/provide/vod | 1365ms |
| 秒播资源 | https://api.zeqaht.com/api.php/provide/vod | 1601ms |
| 蜜源资源 | https://iqiyizyapi.com/api.php/provide/vod | 2026ms |
| 精品资源 | https://www.jingpinx.com/api.php/provide/vod | 2119ms |
| 蕃茄资源 | https://fqzy.me/api.php/provide/vod | 2200ms |

## 成人标记源（受「成人内容过滤」开关控制）

| 名称 | API 地址 | 平均耗时 |
| --- | --- | --- |
| 辣椒资源 | http://apilj.com/api.php/provide/vod | 539ms |
| 155资源 | https://155api.com/api.php/provide/vod | 615ms |
| LSB资源 | https://apilsbzy1.com/api.php/provide/vod | 903ms |
| 玉兔资源 | https://apiyutu.com/api.php/provide/vod | 943ms |
| 滴滴资源 | https://api.ddapi.cc/api.php/provide/vod | 1439ms |
| 鲨鱼资源 | https://shayuapi.com/api.php/provide/vod | 1931ms |

## 维护

采集站域名与线路变动频繁，本清单是 2026-12-06 的快照。长期使用建议：

1. 订阅 `https://raw.githubusercontent.com/erxuw196/libretv-sources/main/libretv-sources.json`（每日自动实测更新），与本清单互补；
2. 在「设置 → 源管理」用批量测活（闪电图标）随时复核；
3. 站点自带健康度机制：连续 2 次失败自动暂停参与搜索，30 分钟 / 24 小时 / 长期三档阶梯停用，成功一次自动降级恢复。
