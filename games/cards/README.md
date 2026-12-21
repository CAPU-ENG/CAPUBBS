# 卡牌清单

`dixit.json` 已随仓库提交，由容器挂载到 `/app/cards/dixit.json`，并在 `.env` 中设置
`GAMES_DIXIT_MANIFEST=/app/cards/dixit.json`。卡面图片本身不入库，需上传到 CDN，
或与清单放在同一目录由服务直接提供。格式：

```json
{
  "base": "https://cdn.example.com/games/dixit/cards/",
  "cards": [
    { "id": "3f2a9c1b", "file": "3f2a9c1b.webp", "thumb": "3f2a9c1b.thumb.webp" }
  ]
}
```

`thumb` 可省略，省略时使用 `file`。牌库张数需不少于“玩家数 × 手牌数”。

`base` 的取值顺序为：`GAMES_CARD_BASE` > 清单中的 `base` > 留空。三者皆空时，
服务从清单所在目录直接提供图片（URL 为 `/games/cards/<file>`），便于本地验证；
线上应填 CDN 地址。

## 卡面来源

原始素材是 1050 张 512×512 的游戏贴图，由 2:3 卡面压扁而成（已用官方卡面比对确认），
需按 2:3 还原。转换脚本为 `tool/dixit-cards.py`（不纳入 Git）：

```bash
python3 -I tool/dixit-cards.py <贴图目录> <输出目录> games/cards/dixit.json
```

输出每张卡的大图 512×768 与缩略图 256×384，均为 WebP。
