# 卡牌清单

`dixit.json` 放在本目录，由容器挂载到 `/app/cards/dixit.json`，并在 `.env` 中设置
`GAMES_DIXIT_MANIFEST=/app/cards/dixit.json`。格式：

```json
{
  "base": "https://cdn.example.com/games/dixit/cards/",
  "cards": [
    { "id": "3f2a9c1b", "file": "3f2a9c1b.webp", "thumb": "3f2a9c1b.thumb.webp" }
  ]
}
```

`thumb` 可省略，省略时使用 `file`。牌库张数需不少于“玩家数 × 手牌数”。
