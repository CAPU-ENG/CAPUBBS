# 游戏平台（/games）

独立于论坛的游戏平台，目前运行在测试服，入口 `https://chexiecdn.top/games/`。平台自带登录页，账号与论坛同一套（由 chexie.net 确认登录态），不跳转到论坛页面；现有《只言片语》与《国王与天使》两个游戏。

整个平台是一个 Go 服务，同时提供前端页面、JSON 接口和 WebSocket，打包为一个 Docker 容器。Web 服务器只需把 `/games` 整段转发给容器，不参与论坛的新旧分流。

```
games/
├── server/                  Go 服务
│   ├── cmd/games/           入口与环境变量配置
│   └── internal/
│       ├── dixit/           只言片语规则（纯状态机，含单元测试）
│       ├── angel/           国王与天使：房间、许愿、分配、汇总表
│       ├── platform/        各游戏共用：房间码与账号占用登记、错误与推送消息
│       ├── rooms/           只言片语房间：成员、房主、计时、暂停、可见性裁剪、推送
│       ├── auth/            论坛 token → 用户名、头像、登录转发（全部走论坛接口）
│       ├── store/           MySQL 持久化（房间快照、对局结果）与建表 SQL
│       ├── cards/           卡牌清单与本地占位卡
│       └── httpapi/         HTTP / WebSocket / 静态文件
├── web/                     前端（Vite + React，移动端优先）
├── cards/                   卡牌清单挂载目录
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

## 账号

- 平台在 `/games` 内提供自己的登录页，不跳转 `/bbs`。
- 前端按论坛同样的方式散列口令后提交，服务端把登录请求转发给论坛账号接口
  （`GAMES_FORUM_API_URL`），再把返回的 token 写成与论坛一致的 Cookie
  （`path=/`、`SameSite=Lax`、HTTPS 下带 `Secure`、可选 `GAMES_COOKIE_DOMAIN`）。
  因此一次登录在 `/games` 与论坛之间通用，游戏服务也不会写入论坛表。
- 登录态由论坛确认：服务拿 token 调论坛接口 `getuser`，不读论坛数据库。确认过的身份在内存中保留，
  1 分钟内直接使用，15 分钟内边用边在后台复核，更久则等论坛答复；论坛连不上时，
  已确认的身份最多继续有效 12 小时，对局不受影响。论坛明确拒绝的 token 立即失效。
- 头像取自论坛接口 `user_profile`，缓存 10 分钟，取不到时沿用上一次的结果。
- 部署在论坛以外的域名时留空 `GAMES_COOKIE_DOMAIN`：Cookie 只属于该域名（HTTPS 下为 `HttpOnly`），
  玩家需要在该域名登录一次。
- 登录失败的提示直接来自论坛接口；同一来源 5 分钟内最多 10 次尝试。
- 退出登录会清除本站 Cookie，并调用论坛的 `logout`。与论坛一致，token 本身
  在有效期内仍可用，只是不再随浏览器发送。
- 转发登录时，论坛记录的来源 IP 是游戏服务的地址，而非玩家地址；
  api.php 只读 `REMOTE_ADDR`，在不改动 `api/` 的前提下无法透传。

## 机器人（仅本地开发）

`GAMES_ALLOW_BOTS=true` 时，房主可在大厅里添加机器人补满座位，一个人也能跑完整局。

- 机器人名为 `机器人1`、`机器人2`…，只能在开局前增删，始终算在线。
- 轮到机器人时，约 1.2 秒后自动行动：随机出牌、随机给一句线索、随机合法投票
  （同样不会投给自己的牌；双票模式下有时只投一票）。
- 揭晓后仍由房主点“下一回合”，或等揭晓时限自动推进。
- 机器人不会成为房主；真人全部离开后房间直接解散。
- 该选项默认关闭，线上不要开启。

## 断线恢复

- 服务端每 10 秒发一次心跳（协议 ping 加一条 `{"type":"beat"}`），没有回应即断开，并在日志中记录
  房间、用户、来源、在线时长和断开原因。
- 前端 25 秒收不到任何消息就视为断线，丢弃旧连接并重连（0.5 秒起，最长间隔 8 秒）；
  网络恢复、或离开页面超过 10 秒后回来，立即换新连接。首次进入房间失败同样自动重试。
- 接口请求 15 秒无响应即放弃，按钮恢复可用。

## 界面

移动端竖屏优先，牌桌布局参考面对面坐法：

- 大厅与对局都把 10 个座位分列左右两侧，中间是牌桌；座位显示论坛头像与 ID，
  并标出房主、说书人、已出牌/已投票、离线与退出。
- 说书顺序在开局时按当时的座位顺序固定（首位说书人随机），对局中不能换座位，
  中途退出的玩家保留原座位；换座只影响下一局。
- 牌桌按可用空间自动选择两张或三张一行并缩放卡牌，保证不需要滚动；
  不能整除时多出的牌放在第一行。自己待确认的牌与其他牌同尺寸。
- 对局中顶栏与阶段条同色随阶段变化；阶段条左侧为轮次、中间为沙漏 + 阶段 + 剩余秒数、
  右侧为回合；“记录”是顶栏按钮，记录与牌桌都用实时座位号标注，多人提名同一张牌时
  号码向上换行展示。
- 解散或退出房间后直接回到游戏详情页。
- 结算页是一面展示柜：每回合一幅画，左右滑动切换，上方是说书人的描述，说书人的牌最大，每张牌标出归属、
  投票者与该玩家本回合得分，长按看大图；说书超时而跳过的回合没有画。“查看分数排行”进入单独界面，含排名、
  累计分数曲线（点头像切换突出的玩家）和各项小指标（`matchStats.ts`，全员为 0 的不显示）。
  中途离开的玩家仍保留头像；再来一局时，已离开的玩家不再占座位。
- 说书人头像由阶段同色的背景（圆圈加连到屏幕边缘的矩形）衬托；换说书人时，同侧沿边滑动，
  跨侧则从一侧缩回、另一侧长出。牌桌顶部不再显示说书人号位与 ID。
- 揭晓得分显示在座位 ID 下方；房间页顶栏不显示账号名，连接呼吸灯跟在游戏名右侧。
- 全站背景为纸张纹理（CSS 内联 SVG 噪声，无额外图片）；手牌上方的确认按钮随阶段变色。
- 对局界面固定一屏：顶栏下方是阶段条（旋转沙漏 + 剩余秒数），中间棋盘可滚动，
  两侧五个座位紧凑排列、整列垂直居中；手牌放大并溢出屏幕底部。
- 点自己的头像弹出菜单（退出房间 / 解散房间）；房主点其他真人玩家的头像弹出菜单（踢出房间 / 转让房主），
  均需二次确认，准备阶段和对局中都可用。其余情况点击无反应。连接状态是游戏名右侧的呼吸灯。
- 轮到自己说书时，牌桌中央显示三行两列的大字“现在开始说书”，约 3.6 秒后消失，不影响操作。
- 说书、仿写、提名最后 10 秒，尚未完成操作的玩家屏幕边框闪烁红光。
- 仿写阶段每有一人提交，牌桌中央就多一张牌背，揭晓时统一翻开。
- 中间整块区域就是牌桌，没有桌面底色，也没有出牌槽位。
- 手牌常驻底部扇形排列：向上拖到中间即为待出，点按待出的牌可撤回，再按确认键提交；
  说书阶段确认后弹窗填写描述，可在弹窗里“换一张”把牌退回手牌。
- 长按手牌放大查看，被查看的那张在手牌中同步抬起；按住滑动时放大的牌与抬起的牌都会跟着手指切换，
  松手收起；牌桌上的牌同样支持长按滑动切换。桌面端改为悬停查看。
- 轮到自己出牌时，长按看牌后不松手继续向上拖，就能把放大的那张拿起，拖到牌桌松手即为待出。
- 提名阶段点按牌桌上的牌选择或取消。
- 揭晓时牌的归属与得票都用座位号标注，主角卡角上是星标，自己的配角卡角上是圆点。
- 右上角是规则与比分：问号展开完整规则，图标展开实时排名；房间码只在大厅显示，
  点击即可复制邀请链接。

- 手机上进入房间后的第一次点击会请求全屏（浏览器只允许由点击触发），退出全屏后不再强制；
  iPhone 不支持网页全屏。iPhone 微信内改用整页跳转且不留历史，避免出现底部工具栏，
  也让微信自带的“复制链接”得到当前房间的地址。
- 全站屏蔽长按菜单与文字选中（输入框除外）。
- 未登录打开房间链接时先显示登录页，登录后直接进入该房间；对局中登录过期同样处理。

## 国王与天使

3–20 人的愿望分配器，规则与房间都在 `server/internal/angel`，不使用只言片语的座位和机器人。

- 进入房间后每人写一个愿望（最多 200 字），分配前可以修改；全员许愿且不少于 3 人后由房主分配。
- 分配为均匀随机的错位排列，不会分到自己的愿望；允许两人互相抽到。
- 分配后每人只能看到自己得到的愿望及其主人（国王），看不到谁得到了自己的愿望。
- 点“查看国王愿望”弹出愿望图片（前端用 canvas 绘制，含国王头像；头像取不到时用 ID 首字代替，CDN 须返回跨域头），可直接下载；iPhone 与微信、QQ 内无法直接下载，改为长按图片保存。
- 房主可下载汇总表 CSV（国王、愿望、天使），界面上不展示内容；以 `= + - @` 开头的单元格前会加 `'`，
  防止表格软件当作公式执行。
- 分配前房主可移出玩家，房主退出时转给下一位；创建后 24 小时仍未分配则解散，
  期间关闭页面或服务重启都不影响房间，任何操作也不延长时间。
- 分配后不再接受新玩家，退出的人可凭链接回来；房主身份不转移，因此汇总表不会落到他人手里。
  点开过愿望即为已查看，成员列表显示各人是否已查看。房间一直保留到所有人都已查看（包括已退出的人），不设上限，
  再过 10 分钟自动解散，期间的操作不延长时间，服务重启也不影响。
- Banner 为 `web/src/assets/angel-banner.webp`，随前端一起打包；详情页与只言片语共用 `GamePage`。
- 分配时把房主、每个愿望及其国王与天使写入 `games_matches` 长期保留（参与者写入 `games_match_players`，
  得分与名次均为 0）；分配前解散的房间不留记录。房间快照随解散删除，愿望不进日志。

房间码在所有游戏之间共用（`games_rooms` 以房间码为主键）。同一账号同时只能在一个房间，但国王与天使另算：
它的房间可能要等一天，所以可以同时在一个国王与天使房间和一个其他游戏的房间里（`platform.NewRegistry` 的参数）。

## 只言片语规则实现

- 3–10 人；开局随机决定首位说书人，之后按座位轮替，回到首位说书人记为一轮；总回合数 = 轮次 × 人数。
- 房间设置：轮次（1–5）、手牌数（4–8，默认 6）、听众出两张（默认关）、听众可以提名两张（默认关，
  超过六人自动开启，房主仍可关掉）、各阶段时限。
- 计分：
  - 无人或全员猜中主角卡：所有投票的听众 +2，说书人 0。
  - 部分猜中：说书人 +3，猜中者 +3；双票模式下只投一票且猜中 +5。
  - 双票模式任一票命中即算猜中；两票不能投同一张；不能投自己的牌。
  - 配角卡每被投一票，其主人 +1（任何情况下都计）。
- 加戏（默认关）：揭晓阶段说书人可申请再说一回合，进入 30 秒表决，牌桌保持揭晓状态。在场听众全部同意才通过，
  未表决视为不同意；所有人答复后才结束，只公布结果，不公布谁反对。通过后原说书人再说一回合，可以连续申请；
  本轮因此多一回合，回合计数照常加一，总回合数不变（可能显示“第 5/4 回合”），之后的说书顺序不受影响。
- 房主可踢出玩家：准备阶段被踢的人可以再进来；游戏开始后不能再进入，直到房间回到准备阶段。
  对局中被踢者的座位与分数保留在排名里。主动退出的玩家不受限制。
- 牌堆抽空后，将弃牌堆洗匀再发。开局要求牌库 ≥ 人数 × 手牌数。
- 超时：说书超时跳过本回合；仿写、提名超时由服务端随机代为操作；揭晓阶段所有在场玩家都点过“下一回合”
  即刻进入下一回合，否则到时自动进入。
- 在场玩家少于 3 人时暂停计时，恢复后继续；最后一回合揭晓后不再暂停，照常进入结算。
- 房间在准备阶段或结算页时，若房主 10 分钟内没有任何操作（其他玩家的操作不算），房间自动解散；
  房主转让或房间进入新阶段时重新计时，对局进行中不受此限制。无人打开的房间仍按 `GAMES_IDLE_MINUTES` 关闭。
- 没有观战：开局后直到回到准备阶段，不接受本局以外的人；退出的玩家可凭房间码或链接回到原座位，分数与手牌保留。
- 说书人退出时跳过当前回合，已出的牌退回各自手牌。
- 房主退出时自动转让；房主可转让房主、解散房间（前端二次确认）。
- 房间码为 4 位数字（1000–9999），房间关闭后可再次使用；同一账号同时只能在一个房间（国王与天使的房间不算）。
- 牌桌共 10 个座位，玩家在开局前自选座位；座位顺序即说书顺序。坐满后不能再进入。
- 排名同分并列（1、1、3）。
- 揭晓前，他人手牌、主角卡、出牌归属和投票都不会下发到前端。

## 本地开发

本地需要两个服务：论坛 PHP 服务（用于登录）和游戏 Go 服务。两者都在 `localhost` 上，Cookie 不区分端口，因此登录态可以共用。

```bash
# 1. 论坛（仓库根目录）
php -c php.ini -S localhost:8080 router.php

# 2. 前端构建
cd games/web && npm install && npm run build

# 3. 游戏服务（数据库连接直接取自本地 config.php）
GAMES_DB_DSN="$(php -r 'require "config.php"; echo CAPUBBS_DB_USERNAME.":".CAPUBBS_DB_PASSWORD."@tcp(127.0.0.1:3306)/capubbs?charset=utf8mb4";')" \
GAMES_AUTO_MIGRATE=true \
GAMES_FORUM_API_URL=http://localhost:8080/api/api.php \
GAMES_DIXIT_MANIFEST=../../tool/dixit-out/dixit.json \
GAMES_ALLOW_BOTS=true \
GAMES_ADDR=127.0.0.1:8090 go run -C games/server ./cmd/games
```

打开 `http://localhost:8090/games/` 并在平台自己的登录页登录即可。改前端时可用 `npm run dev`（`http://localhost:5180/games/`，接口代理到 8090）。

卡面需要先用 `tool/dixit-cards.py` 转换到 `tool/dixit-out/`（见 `cards/README.md`）；未配置清单时服务使用 120 张生成的占位卡。

测试：

```bash
cd games/server && go test -race ./...
cd games/web && npm run typecheck
```

## 配置

见 `.env.example`。主要变量：

| 变量 | 说明 |
| --- | --- |
| `GAMES_DB_DSN` | MySQL 连接，只需读写 `games_*` 表，可以是独立的库 |
| `GAMES_AUTO_MIGRATE` | 启动时建表（`server/internal/store/schema.sql`） |
| `GAMES_DIXIT_MANIFEST` | 卡牌清单路径，空则使用占位卡 |
| `GAMES_CARD_BASE` | 卡面 CDN 地址；与清单 `base` 同为空时由本服务直接提供图片 |
| `GAMES_FORUM_API_URL` | 论坛账号接口地址，登录、登录态确认和头像都依赖它；未设置时无法登录 |
| `GAMES_FORUM_BASE` | 论坛页面所在地址（注册链接），与论坛同域时留空 |
| `GAMES_COOKIE_DOMAIN` | 会话 Cookie 域名（如 `chexie.net`），空则仅限当前主机 |
| `GAMES_ASSET_BASE` | 论坛头像（`/bbsimg`）所在地址，与论坛不同域时填写 |
| `GAMES_ALLOW_BOTS` | 允许房主添加机器人，仅本地开发使用，默认关闭 |
| `GAMES_IDLE_MINUTES` | 无人在线的房间多久后关闭，默认 30 |

## 卡面上传

转换完成后用 `tool/dixit-upload.php` 上传到 COS（复用 `storage.php` 的签名与凭据）：

```bash
# 先试运行，确认文件名与前缀
php tool/dixit-upload.php tool/dixit-out games/cards/dixit.json --dry-run

# 先传几张检查地址是否可访问
php tool/dixit-upload.php tool/dixit-out games/cards/dixit.json --limit=4

# 确认无误后完整上传，并改写清单
php tool/dixit-upload.php tool/dixit-out games/cards/dixit.json
```

文件名取内容 SHA-1 加后缀，与其他图片放在同一前缀下（默认
`assets/images/posters/<年>/<月>/`，可用 `--prefix=` 指定），不单独建目录；
同名即同内容，重复运行会跳过已存在的对象。上传成功后脚本会把清单中的
`file`/`thumb` 改成哈希文件名并写入 `base`。

## 部署

```bash
cd games
cp .env.example .env   # 填写数据库连接等
docker compose up -d --build
```

容器只监听宿主机 `127.0.0.1:8090`。Web 服务器把 `/games` 转发过去即可，WebSocket 需要单独一条规则。

Apache（需启用 `proxy`、`proxy_http`、`proxy_wstunnel`）：

```apache
ProxyPreserveHost On
ProxyPass        /games/ws/ ws://127.0.0.1:8090/games/ws/
ProxyPass        /games     http://127.0.0.1:8090/games
ProxyPassReverse /games     http://127.0.0.1:8090/games
```

Nginx（`$connection_upgrade` 需在 `http` 段定义 `map $http_upgrade $connection_upgrade { default upgrade; '' close; }`）：

```nginx
location /games {
    proxy_pass http://127.0.0.1:8090;
    proxy_set_header Host $host;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_read_timeout 120s;
}
```

`Host` 必须原样传给容器，否则同源校验会拒绝写操作和 WebSocket。

## 当前部署：测试服（ssh forum）

- 目录 `/srv/capubbs-games`：`compose.yaml`、`games.env`（0600）、`cards/dixit.json`、运行镜像的 `Dockerfile`。
  镜像标签固定为 `capubbs-games:live`，端口只监听 `127.0.0.1:8090`。
- 数据库：宿主机 MariaDB 的 `capubbs_games` 库，经 `/run/mysqld` socket 连接；用户 `games` 只能对该库增删改查，
  表由 root 按 `schema.sql` 建好。
- 登录态、头像：`GAMES_FORUM_API_URL=https://chexie.net/api/api.php`，注册链接 `GAMES_FORUM_BASE=https://chexie.net`，
  头像 `GAMES_ASSET_BASE=https://asset.chexiecdn.top`，`GAMES_COOKIE_DOMAIN` 留空。
- 分流：80/443 由 MetroVenture 测试站（`/opt/metroventure-test`）的 Caddy 占用，它加载 `/srv/caddy-sites/*.caddy`，
  其中 `chexiecdn.caddy` 把 `/games` 转发到容器（共用 Docker 网络 `caddy-sites`），首页跳转 `/games/`，其余 404。
  修改该文件后需重启 `metroventure-test-app-1`；部署 MetroVenture 时游戏连接会断开几秒并自动重连。
- CDN/COS 的 Referer 白名单需包含 `chexiecdn.top`，否则前端文件、卡面和头像返回 403。
- 前端的哈希文件经 CDN 加载：发布构建带 `GAMES_CDN_BASE=https://asset.chexiecdn.top/assets/games/`，并在更新容器之前
  把 `dist/assets` 传到该路径。页面本身、图标和接口仍由本站提供；不带该变量构建即恢复同源加载。
- 首屏：`index.html` 在脚本加载的同时就请求登录状态与游戏信息，React 单独成包，更新游戏时不用重新下载。

服务器内存小，不在上面编译：本地构建 `web/dist` 和 linux/amd64 二进制（`CGO_ENABLED=0 GOOS=linux GOARCH=amd64`），
放进 `tool/games-forum/pkg` 后传到上述目录，再执行：

```bash
docker build -t capubbs-games:<短 SHA> .
docker tag capubbs-games:live capubbs-games:previous
docker tag capubbs-games:<短 SHA> capubbs-games:live
docker compose up -d
```

回滚：`docker tag capubbs-games:previous capubbs-games:live && docker compose up -d`。

## 正式服（capu2026，已停用）

容器已停止，`chexie.net/games` 由 Apache 临时跳转（302）到 `https://chexiecdn.top/games`，保留后面的路径和参数。
搬回时用 `/data/capubbs/stack/apache-site.conf.before-games-redirect-*` 中的代理配置替换跳转规则，再启动容器。

以下为原部署方式，恢复时参考。其中数据库只读 `userinfo` 的授权对应提交 `e0154e1c` 之前的实现。


- 容器：`/data/capubbs/stack/compose.yaml` 中的 `games` 服务（`capubbs-games`），与 `capubbs-web`、`db`
  同在 compose 网络内，不对外开放端口。镜像标签不写进 `.env`（论坛的 release.sh 会整体改写它），
  固定使用 `capubbs-games:live`。
- 配置：`/data/capubbs/config/games.env`（0600），数据库地址为 `db:3306`；`GAMES_AUTO_MIGRATE=false`。
- 数据库：用户 `games` 只能读 `userinfo` 的 `username/token/tokentime/icon` 四列，
  只能对 `games_rooms`、`games_matches`、`games_match_players` 增删改查；三张表由 root 按 `schema.sql` 建好。
- 卡面：COS `assets/dixit/`（在桶的公开读范围内），经 CDN `https://asset.chexiecdn.top/assets/dixit/` 访问；
  清单在 `/data/capubbs/games/cards/dixit.json`，以只读方式挂载到容器。
- Apache：`apache-site.conf` 顶部加载 `mod_proxy_http`，443 虚拟主机内：

  ```apache
  <Location "/games">
      ProxyPass "http://capubbs-games:8090/games" upgrade=websocket timeout=120
      ProxyPassReverse "http://capubbs-games:8090/games"
      ProxyPreserveHost On
      RequestHeader set X-Forwarded-Proto "https"
  </Location>
  ```

  站点文件以单文件方式挂载，修改时必须原地覆盖（保持 inode），再 `apache2ctl -t` 与 `apache2ctl graceful`，无需重建 web 容器。

更新游戏服务：

```bash
git archive --format=tar.gz --prefix=games-src/ HEAD:games -o games.tar.gz   # 本地
# 上传到 capu2026 后，在 /data/capubbs/games/build 解压并构建：
sudo docker build -t capubbs-games:<短 SHA> games-src
sudo docker tag capubbs-games:live capubbs-games:previous
sudo docker tag capubbs-games:<短 SHA> capubbs-games:live
cd /data/capubbs/stack && sudo docker compose up -d --no-deps games
```

回滚：`sudo docker tag capubbs-games:previous capubbs-games:live`，再执行同样的 `up -d --no-deps games`。

卡面上传（本地，`tool/` 不入库）：`node tool/dixit-upload-cos.mjs tool/dixit-out tool/dixit-out/dixit.json tool/dixit-prod/dixit.json`，
直接并发上传全部文件（以内容哈希命名，重复上传无害），抽检 CDN 后写出指向 CDN 的清单。

## 接口

除 `me`、`login` 外，所有接口都需要登录 Cookie。写操作为 `POST` + JSON，跨站来源一律拒绝。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/games/api/me` | 当前用户、所在房间、是否可登录 |
| POST | `/games/api/login` | `{username, password}`，password 为与论坛一致的 MD5；成功后下发会话 Cookie |
| POST | `/games/api/logout` | 退出登录并清除 Cookie |
| POST | `/games/api/dixit/rooms` | 创建房间，返回 `code` |
| GET | `/games/api/dixit/rooms/{code}` | 房间视图（按查看者裁剪） |
| POST | `/games/api/dixit/rooms/{code}/{action}` | `join` `leave` `dissolve` `transfer{to}` `kick{to}` `settings{settings}` `start` `story{card,clue}` `submit{cards}` `vote{cards}` `next` `encore` `encorevote{agree}` `reset` |
| POST | `/games/api/angel/rooms` | 创建国王与天使房间，返回 `code` |
| GET | `/games/api/angel/rooms/{code}` | 房间视图（按查看者裁剪） |
| POST | `/games/api/angel/rooms/{code}/{action}` | `join` `leave` `dissolve` `remove{to}` `wish{wish}` `draw` |
| GET | `/games/api/angel/rooms/{code}/wishes.csv` | 愿望汇总表，仅房主、分配后可用 |
| GET | `/games/ws/angel/{code}` | 同下 |
| GET | `/games/ws/dixit/{code}` | WebSocket，推送 `{"type":"state","room":…}`、`{"type":"beat"}` 与 `{"type":"gone","reason":…}` |
