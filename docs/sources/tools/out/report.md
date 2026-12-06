# 采集源实测报告 2026-12-06

- 候选 78，存活 60，域名 + 品牌两级去重后 **35**
- 交付 27，**剔除成人标记源 8**，不可用 18
- 海外片库 >=500 的交付源：27

> 口径：桶值来自 `{api}?ac=videolist&t=<type_id>&pg=1` 的 `total` 字段。
> MacCMS 的「电影」通常按类型切（动作片/喜剧片…），地区只在剧集/动漫/综艺上体现，
> 因此「欧美电影」「日韩电影」两桶在多数站为 0 属于数据事实。

## 交付源（按海外片库降序）

| 名称 | API | 分类数 | 海外片库 | 欧美剧 | 日韩剧 | 港台剧 | 欧美电影 | 日韩电影 | 海外综艺 | 海外动漫 | 延迟 | 镜像 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 巨量资源 | https://api.juliang.live/api/provide/vod | 72 | 33155 | 5991 | 7604 | 5299 | 0 | 0 | 2274 | 11987 | 1974ms | 0 |
| 暴风资源 | https://bfzy2.tv/api.php/provide/vod | 48 | 23895 | 6784 | 4307 | 3317 | 0 | 0 | 1741 | 7746 | 4008ms | 1 |
| 量子资源 | https://cj.lziapi.com/api.php/provide/vod | 40 | 21336 | 5936 | 4710 | 2704 | 0 | 0 | 2576 | 5410 | 4402ms | 0 |
| 非凡资源 | https://cj.ffzyapi.com/api.php/provide/vod | 31 | 21004 | 5492 | 4015 | 2731 | 0 | 0 | 1629 | 7137 | 2909ms | 1 |
| 电影天堂资源 | https://caiji.dyttzyapi.com/api.php/provide/vod | 32 | 19515 | 6432 | 3831 | 2325 | 0 | 0 | 925 | 6002 | 820ms | 0 |
| 优质资源·yyzytv | https://api.yyzy-tv.vip/inc/apijson.php | 62 | 17720 | 5283 | 4241 | 2467 | 0 | 0 | 1048 | 4681 | 3595ms | 1 |
| 优质资源·1080zyku | https://api.1080zyku.com/inc/api_mac10.php | 62 | 17720 | 5283 | 4241 | 2467 | 0 | 0 | 1048 | 4681 | 1553ms | 0 |
| ikun | https://ikunzyapi.com/api.php/provide/vod | 53 | 17208 | 6103 | 4815 | 1205 | 0 | 0 | 1353 | 3732 | 3370ms | 0 |
| 魔都资源 | https://www.mdzyapi.com/api.php/provide/vod | 42 | 16823 | 5473 | 4269 | 1049 | 0 | 0 | 838 | 5194 | 4708ms | 1 |
| 无尽资源 | https://api.wujinapi.com/api.php/provide/vod | 63 | 14037 | 2809 | 2957 | 1958 | 0 | 0 | 635 | 5678 | 1044ms | 0 |
| 最大资源 | https://api.zuidapi.com/api.php/provide/vod | 59 | 13621 | 3662 | 3605 | 0 | 0 | 0 | 673 | 5681 | 3978ms | 1 |
| 金鹰资源·jyzyapi | https://jyzyapi.com/provide/vod | 44 | 12237 | 4283 | 3104 | 843 | 0 | 0 | 970 | 3037 | 882ms | 0 |
| 金鹰资源·jinyingzy | https://jinyingzy.com/api.php/provide/vod | 44 | 12237 | 4283 | 3104 | 843 | 0 | 0 | 970 | 3037 | 1869ms | 0 |
| 虎牙资源 | https://www.huyaapi.com/api.php/provide/vod | 44 | 12225 | 4278 | 3098 | 843 | 0 | 0 | 972 | 3034 | 1847ms | 0 |
| 速播资源 | https://subocj.com/api.php/provide/vod | 44 | 12222 | 4271 | 3096 | 844 | 0 | 0 | 970 | 3041 | 1326ms | 2 |
| 豪华资源 | https://hhzyapi.com/api.php/provide/vod | 48 | 12221 | 4281 | 3091 | 843 | 0 | 0 | 972 | 3034 | 1565ms | 0 |
| 极速资源 | https://jszyapi.com/api.php/provide/vod | 48 | 12169 | 4273 | 3083 | 821 | 0 | 0 | 971 | 3021 | 4337ms | 0 |
| 光速资源 | https://api.guangsuapi.com/api.php/provide/vod | 44 | 11944 | 4286 | 3104 | 846 | 0 | 0 | 698 | 3010 | 2651ms | 0 |
| 红牛资源 | https://www.hongniuzy2.com/api.php/provide/vod | 44 | 11928 | 4281 | 3094 | 845 | 0 | 0 | 698 | 3010 | 5880ms | 1 |
| 如意资源 | https://cj.rycjapi.com/api.php/provide/vod | 39 | 11108 | 2487 | 3164 | 520 | 0 | 0 | 1153 | 3784 | 4736ms | 0 |
| 秒播资源 | https://api.zeqaht.com/api.php/provide/vod | 48 | 9779 | 3332 | 1721 | 728 | 0 | 0 | 964 | 3034 | 2858ms | 0 |
| 蜜源资源 | https://iqiyizyapi.com/api.php/provide/vod | 43 | 8440 | 2739 | 2193 | 449 | 0 | 0 | 611 | 2448 | 5781ms | 0 |
| 尤酷资源 | https://api.ukuapi.com/api.php/provide/vod | 29 | 5713 | 2634 | 2696 | 383 | 0 | 0 | 0 | 0 | 6363ms | 1 |
| 360采集 | https://360zy.com/api.php/provide/vod | 51 | 4147 | 968 | 1127 | 274 | 0 | 0 | 267 | 1511 | 2246ms | 0 |
| 麒麟影音 | https://www.qlys.cc/api.php/provide/vod | 24 | 3504 | 1335 | 1848 | 321 | 0 | 0 | 0 | 0 | 1132ms | 0 |
| 猫眼资源 | https://api.maoyanapi.top/api.php/provide/vod | 53 | 2708 | 858 | 678 | 207 | 0 | 0 | 70 | 895 | 676ms | 0 |
| 建安资源 | http://154.219.117.232:9981/jacloudapi.php/provide/vod | 21 | 1059 | 370 | 150 | 539 | 0 | 0 | 0 | 0 | 436ms | 0 |

## 已剔除的成人标记源（不进交付物）

| 名称 | API | 分类数 | 成人分类占比 | 镜像 |
| --- | --- | ---: | ---: | ---: |
| 辣椒资源 | http://apilj.com/api.php/provide/vod | 30 | 0.30 | 0 |
| 鲨鱼资源 | https://shayuapi.com/api.php/provide/vod | 22 | 0.45 | 0 |
| 155资源 | https://155api.com/api.php/provide/vod | 24 | 0.67 | 0 |
| 蕃茄资源 | https://fqzy.me/api.php/provide/vod | 30 | 0.53 | 0 |
| 精品资源 | https://www.jingpinx.com/api.php/provide/vod | 29 | 0.48 | 0 |
| 玉兔资源 | https://apiyutu.com/api.php/provide/vod | 25 | 0.52 | 1 |
| 滴滴资源 | https://api.ddapi.cc/api.php/provide/vod | 28 | 0.29 | 0 |
| 乐播资源 | https://lbapi9.com/api.php/provide/vod | 17 | 0.59 | 0 |

## 不可用

| 名称 | API | 原因 |
| --- | --- | --- |
| 索尼资源 | https://suoniapi.com/api.php/provide/vod | 未通过 |
| 百度资源 | https://api.apibdzy.com/api.php/provide/vod | fetch failed |
| 天涯资源 | http://tyyszy.com/api.php/provide/vod | 未通过 |
| 无尽资源 | https://api.wujinapi.me/api.php/provide/vod | 未通过 |
| 金蝉资源 | https://zy.jinchancaiji.com/api.php/provide/vod | fetch failed |
| 闪电资源 | http://sdzyapi.com/api.php/provide/vod | 未通过 |
| 丫丫资源 | https://cj.yayazy.net/api.php/provide/vod | 未通过 |
| ckzy采集 | https://ckzy.me/api.php/provide/vod | 未通过 |
| 新4K采集 | http://cmsyun2.qijiyun.vip/api.php/provide/vod | 未通过 |
| 牛牛资源 | https://api.niuniuzy.me/api.php/provide/vod | 未通过 |
| 乐视资源 | https://leshiapi.com/api.php/provide/vod | fetch failed |
| 无尽采集 | https://api.wujinapi.net/api.php/provide/vod | 未通过 |
| 卧龙资源 | https://wolongzyw.com/api.php/provide/vod | fetch failed |
| 天涯资源 | https://tyyszyapi.com/api.php/provide/vod | 未通过 |
| wujincc | https://api.wujinapi.cc/api.php/provide/vod | 未通过 |
| 快帆资源 | https://api.kuaifan.tv/api.php/provide/vod | fetch failed |
| 小绵阳资源 | https://vs.okcdn100.top/api.php/provide/vod | HTTP 404 |
| 海外看资源 | https://haiwaikan.com/api.php/provide/vod | fetch failed |