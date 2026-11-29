<?php
/**
 * jiekoufunc.php — Direct-callable business functions for CAPUBBS.
 *
 * Replaces the HTTP cURL → XML → parse roundtrip of jiekouapi.php with
 * direct PHP function calls that return arrays.  Each returned array
 * corresponds to the <info> blocks that callers (mainfunc, request) expect.
 *
 * PHP 5.6 & PHP 8 compatible.  MySQL 5.7 / 8.0 / 9.0+ compatible.
 */

require_once __DIR__.'/../lib.php';
require_once __DIR__.'/lib/helpers.php';
require_once __DIR__.'/lib/db.php';
require_once __DIR__.'/lib/Mailer.php';
require_once __DIR__.'/lib/ApiError.php';

$GLOBALS['validtime'] = 60 * 60 * 24 * 7;   // 7 days
$GLOBALS['attachroot'] = __DIR__ . "/../bbs/attachment/";
$GLOBALS['_jiekoufunc_nowuser'] = null;

// ============================================================================
//  Utility functions
// ============================================================================

/**
 * 验证 bid 是否存在于 boardinfo 表中。
 * 使用静态缓存避免同一请求中重复查询数据库。
 *
 * @param mysqli $con  数据库连接
 * @param int   $bid  版块 ID
 * @return bool        true = 存在于 boardinfo（或 bid <= 0 为特殊值放行）
 */
function jiekoufunc_is_valid_bid($con, $bid) {
    $bid = intval($bid);
    if ($bid <= 0) return true;  // bid=0（全部版块）和 bid=-1（搜索全站）是特殊值
    static $valid_bids = null;
    if ($valid_bids === null) {
        $valid_bids = array();
        $result = mysqli_query($con, "select bid from boardinfo where bid!=0");
        while ($row = mysqli_fetch_row($result)) {
            $valid_bids[intval($row[0])] = true;
        }
    }
    return isset($valid_bids[$bid]);
}

// ============================================================================
//  Business functions — Read-only
// ============================================================================

function jiekoufunc_bbsinfo($con, $bid, $name) {
    $askforall = 1;
    if ($bid != 0) {
        $askforall = 0;
        $statement = "select * from boardinfo where bid=$bid";
    } else {
        $statement = "select * from boardinfo where bid!=0 order by bid";
    }
    $results = mysqli_query($con, $statement);
    $infos = array();
    while ($res = mysqli_fetch_array($results)) {
        $info = array();
        foreach ($res as $key => $value) {
            if (is_long($key)) continue;
            if ($key == "key" || $key == "msg") continue;
            if ($key == "bid") $bid = $value;
            $info[$key] = $value;
        }
        if ($askforall == 0) {
            $date = date("Y-m-d");
            $time1 = strtotime("$date 00:00:00");
            $time2 = strtotime("$date 23:59:59");
            $statement = "select
                (select count(*) from threads where bid=$bid) as topics,
                /* 新版版面标题卡片需要真实回复总数，保留原有统计字段并追加 replies。 */
                (select coalesce(sum(reply), 0) from threads where bid=$bid) as replies,
                (select count(*) from threads where bid=$bid && extr=1) as extr,
                (select count(*) from threads where bid=$bid && postdate='$date') as newpost,
                (select count(*) from posts where bid=$bid && replytime>=$time1 && replytime<=$time2) as newreply";
            $resultt = mysqli_query($con, $statement);
            $counts = mysqli_fetch_assoc($resultt);
            $info['topics'] = $counts['topics'];
            $info['replies'] = $counts['replies'];
            $info['extr'] = $counts['extr'];
            $info['newpost'] = $counts['newpost'];
            $info['newreply'] = $counts['newreply'];
        }
        $infos[] = $info;
    }
    return $infos;
}

function jiekoufunc_getuser($con, $token) {
    $nowtime = time();
    if ($token == "") {
        return array(array('username' => '', 'rights' => '0'));
    }
    $statement = "select username,rights from userinfo where token='$token' && $nowtime<=tokentime+{$GLOBALS['validtime']}";
    $result = mysqli_query($con, $statement);
    if (mysqli_num_rows($result) == 0) {
        return array(array('username' => '', 'rights' => '0'));
    }
    $res = mysqli_fetch_row($result);
    return array(array('username' => $res[0], 'rights' => $res[1]));
}

function jiekoufunc_userexists($con, $params) {
    $user_raw = isset($params['user']) ? $params['user'] : '';
    if (strstr($user_raw, "'") != "") {
        return array(array('code' => '2'));
    }
    $user = mysqli_real_escape_string($con, $user_raw);
    $statement = "select * from userinfo where username='$user' limit 1";
    if (mysqli_num_rows(mysqli_query($con, $statement)) == 0) {
        return array(array('code' => '0'));
    } else {
        return array(array('code' => '1'));
    }
}

function jiekoufunc_user_profile($con, $params) {
    $username = '';
    foreach (array('username', 'user', 'view') as $key) {
        if (isset($params[$key]) && !is_array($params[$key]) && trim($params[$key]) !== '') {
            $username = strval($params[$key]);
            break;
        }
    }

    if ($username === '') {
        return jiekoufunc_report('14', '缺少用户名。');
    }

    $viewer = '';
    if (isset($params['token']) && $params['token'] !== '') {
        $viewer_user = jiekoufunc_token2user($con, $params['token']);
        if ($viewer_user) {
            $viewer = $viewer_user['username'];
        }
    }

    $include_tags = isset($params['tag']) ? intval($params['tag']) : 0;
    $rows = jiekoufunc_view_user_array($con, $username, $viewer, $include_tags);
    if (count($rows) === 0) {
        return jiekoufunc_report('3', '用户不存在。');
    }

    $decoration = floor_decoration_query_for_username($con, $username);
    foreach ($rows as &$row) {
        $row['floorDecoration'] = $decoration;
    }
    unset($row);

    $include_medals = isset($params['medal']) && intval($params['medal']) === 1;
    if ($include_medals) {
        $profile_usernames = array();
        foreach ($rows as $row) {
            if (isset($row['username']) && strval($row['username']) !== '') {
                $profile_usernames[] = strval($row['username']);
            }
        }
        $medals_by_username = function_exists('medal_query_profile_by_usernames')
            ? medal_query_profile_by_usernames($con, $profile_usernames)
            : array();
        foreach ($rows as &$row) {
            $profile_username = isset($row['username']) ? strval($row['username']) : '';
            $row['medals'] = isset($medals_by_username[$profile_username])
                ? $medals_by_username[$profile_username]
                : array();
        }
        unset($row);
    }

    return array_merge(array(array('code' => '0', 'count' => strval(count($rows)))), $rows);
}

function jiekoufunc_hot($con, $token, $params) {
    $hotnum = 10;
    if (isset($params['hotnum']) && $params['hotnum'])
        $hotnum = $params['hotnum'];
    $text_param = isset($params['text']) ? strtolower(trim(strval($params['text']))) : '';
    $include_text = in_array($text_param, array('1', 'true', 'yes', 'on'), true);
    $time = time();
    $infos = array();
    $nowuser = '';

    $statement = "select username from userinfo where token='$token' && $time<=tokentime+{$GLOBALS['validtime']}";
    $results = mysqli_query($con, $statement);
    if (mysqli_num_rows($results) == 0) {
        $infos[] = array('nowuser' => '');
    } else {
        $res = mysqli_fetch_array($results);
        $nowuser = $res[0];
        $infos[] = array('nowuser' => $nowuser);
    }

    $text_select = '';
    if ($include_text) {
        $latest_text = "
            select latest_post.text
            from posts as latest_post force index (unique_btp_id)
            where latest_post.bid=recent_threads.bid and latest_post.tid=recent_threads.tid
            order by latest_post.pid desc
            limit 1";
        if ($nowuser === '') {
            $text_select = ",case when recent_threads.bid=1 then null else ($latest_text) end as text";
        } else {
            $text_select = ",($latest_text) as text";
        }
    }

    // Legacy callers keep excluding global pins unless explicitly requested.
    $global_top_filter = isset($params['include_global_top']) && strval($params['include_global_top']) === '1'
        ? '' : 'where thread_global_top.bid is null';
    $recent_threads = "
        select threads.bid,threads.tid,threads.title,threads.author,threads.replyer,threads.click,threads.reply,
        threads.extr,threads.top,threads.locked,threads.timestamp,threads.postdate,
        case
            when thread_global_top.bid is null then 0
            else 1
        end as global_top
        from threads left join thread_global_top on threads.bid=thread_global_top.bid and threads.tid=thread_global_top.tid
        $global_top_filter
        order by threads.timestamp desc
        limit 0,$hotnum";

    // Keep the indexed comparison, then reject case/space-equivalent usernames.
    $avatarUsername = "case when octet_length(recent_threads.replyer)>0
        then recent_threads.replyer else recent_threads.author end";
    $results = mysqli_query($con, "
        select recent_threads.bid,recent_threads.tid,recent_threads.title,recent_threads.author,
        recent_threads.replyer,recent_threads.click,recent_threads.reply,recent_threads.extr,
        recent_threads.top,recent_threads.locked,recent_threads.timestamp,recent_threads.postdate,
        home_author.icon$text_select,
        recent_threads.global_top
        from ($recent_threads) as recent_threads
        left join userinfo as home_author
            on home_author.username=($avatarUsername)
            and cast(home_author.username as binary)=cast(($avatarUsername) as binary)
        order by recent_threads.timestamp desc");
    while ($res = mysqli_fetch_array($results)) {
        $info = array();
        foreach ($res as $key => $value) {
            if (is_long($key)) continue;
            $info[$key] = $value;
        }
        $infos[] = $info;
    }
    return $infos;
}

function jiekoufunc_random_thread($con, $token) {
    $viewer = jiekoufunc_token2user($con, $token);
    $visibility_condition = $viewer ? '' : ' and threads.bid!=1';
    $from_and_where = "
        from threads
        inner join boardinfo on boardinfo.bid=threads.bid
        where boardinfo.hide=0$visibility_condition";

    $count_result = mysqli_query($con, "select count(*) as total$from_and_where");
    if ($count_result === false) {
        return jiekoufunc_report('8', '随机帖子查询失败。');
    }

    $count_row = mysqli_fetch_assoc($count_result);
    $thread_count = intval(isset($count_row['total']) ? $count_row['total'] : 0);
    if ($thread_count <= 0) {
        return jiekoufunc_report('3', '暂无可浏览的帖子。');
    }

    // 使用服务端毫秒时间戳作为种子；截取 7 位散列可兼容 32 位 PHP 整数。
    $seed = sprintf('%.0f', floor(microtime(true) * 1000));
    $random_value = hexdec(substr(hash('sha256', $seed), 0, 7));
    $offset = intval($random_value % $thread_count);

    $thread_result = mysqli_query($con, "
        select threads.bid,threads.tid
        $from_and_where
        order by threads.bid,threads.tid
        limit $offset,1");
    if ($thread_result === false) {
        return jiekoufunc_report('8', '随机帖子查询失败。');
    }

    $thread = mysqli_fetch_assoc($thread_result);
    if (!$thread) {
        return jiekoufunc_report('3', '暂无可浏览的帖子。');
    }

    return array(
        array('code' => '0'),
        array('bid' => intval($thread['bid']), 'tid' => intval($thread['tid']))
    );
}

function jiekoufunc_global_top($con, $token) {
    $time = time();
    $infos = array();

    $statement = "select username from userinfo where token='$token' && $time<=tokentime+{$GLOBALS['validtime']}";
    $results = mysqli_query($con, $statement);
    if (mysqli_num_rows($results) == 0) {
        $infos[] = array('nowuser' => '');
    } else {
        $res = mysqli_fetch_array($results);
        $infos[] = array('nowuser' => $res[0]);
    }

    $results = mysqli_query($con, "
        select threads.bid,threads.tid,title,author,replyer,click,reply,extr,top,locked,timestamp,postdate,
        case when thread_global_top.bid is null then 0 else 1 end as global_top
        from threads left join thread_global_top on threads.bid=thread_global_top.bid and threads.tid=thread_global_top.tid
        where thread_global_top.bid is not null
        order by timestamp desc");

    while ($res = mysqli_fetch_array($results)) {
        $info = array();
        foreach ($res as $key => $value) {
            if (is_long($key)) continue;
            $info[$key] = $value;
        }
        $infos[] = $info;
    }
    return $infos;
}

function jiekoufunc_tidinfo($con, $bid, $tid) {
    $statement = "select * from threads where bid=$bid && tid=$tid";
    return jiekoufunc_view_bbs_array($con, $statement);
}

function jiekoufunc_recentpost($con, $view, $limit_raw = '', $offset_raw = '') {
    $view = mysqli_real_escape_string($con, $view);
    $limit_val = _parse_limit($limit_raw, 10);
    $offset_val = max(0, intval($offset_raw));
    $limit_clause = ($limit_val === null)
        ? ($offset_val > 0 ? " limit $offset_val,18446744073709551615" : '')
        : " limit $offset_val,$limit_val";
    $results = mysqli_query($con, "select bid,tid,pid,title,author,replytime as timestamp from posts where author='$view' and pid=1 order by replytime desc$limit_clause");
    $infos = array();
    $infos[] = array('nowuser' => '');
    while ($res = mysqli_fetch_array($results)) {
        $info = array();
        foreach ($res as $key => $value) {
            if (is_long($key)) continue;
            $info[$key] = $value;
        }
        $infos[] = $info;
    }
    return $infos;
}

function jiekoufunc_recentreply($con, $view, $limit_raw = '', $offset_raw = '', $replies_only = false) {
    $view = mysqli_real_escape_string($con, $view);
    $limit_val = _parse_limit($limit_raw, 10);
    $offset_val = max(0, intval($offset_raw));
    $limit_clause = ($limit_val === null)
        ? ($offset_val > 0 ? " limit $offset_val,18446744073709551615" : '')
        : " limit $offset_val,$limit_val";
    $reply_clause = $replies_only ? ' and pid>1' : '';
    $results = mysqli_query($con, "select title, bid, tid, pid, updatetime from posts where author='$view'$reply_clause order by updatetime desc$limit_clause");
    $infos = array();
    $infos[] = array('nowuser' => '');
    while ($res = mysqli_fetch_array($results)) {
        $info = array();
        foreach ($res as $key => $value) {
            if (is_long($key)) continue;
            $info[$key] = $value;
        }
        $infos[] = $info;
    }
    return $infos;
}

function jiekoufunc_rights($con, $bid, $token) {
    $a = jiekoufunc_getrights($con, $bid, $token);
    return array(array('username' => $a[1], 'code' => strval($a[0])));
}

function jiekoufunc_getpages($con, $bid, $tid) {
    if ($tid == 0) {
        $statement = "select count(*) from threads where bid=$bid";
        $results = mysqli_query($con, $statement);
        $res = mysqli_fetch_row($results);
        $num = intval($res[0]);
        $pages = ceil($num / 25);
    } else {
        $statement = "select reply from threads where bid=$bid && tid=$tid";
        $results = mysqli_query($con, $statement);
        $res = mysqli_fetch_row($results);
        $num = intval($res[0]);
        $pages = ceil(($num + 1) / 12);
    }
    return array(array('code' => '0', 'pages' => strval($pages)));
}

function jiekoufunc_getlznum($con, $bid, $tid) {
    $author = "";
    $statement = "select author from threads where bid=$bid && tid=$tid";
    $results = mysqli_query($con, $statement);
    if (mysqli_num_rows($results) != 0) {
        $result = mysqli_fetch_row($results);
        $author = mysqli_real_escape_string($con, $result[0]);
    }
    if ($author == "") {
        return array(array('num' => '0'));
    }
    $statement = "select pid from posts where bid=$bid && tid=$tid && author='$author'";
    $results = mysqli_query($con, $statement);
    $num = mysqli_num_rows($results);
    return array(array('num' => strval($num)));
}

function jiekoufunc_getnum($con) {
    $time = time();
    $year = date("Y", $time);
    $month = date("m", $time);
    $day = date("d", $time);

    $statement = "select * from sign where year=$year && month=$month && day=$day order by hour, minute, second";
    $results = mysqli_query($con, $statement);
    $sign_num = mysqli_num_rows($results);

    $statement = "select username from userinfo where $time<=tokentime+600";
    $result = mysqli_query($con, $statement);
    $online_num = mysqli_num_rows($result);

    $statement = "select field1,field2 from mainpage where id=-2";
    $result = mysqli_query($con, $statement);
    $res = mysqli_fetch_row($result);
    $maxnum = intval($res[0]);
    $thattime = intval($res[1]);

    if ($online_num > $maxnum) {
        $maxnum = $online_num;
        $thattime = $time;
        $statement = "update mainpage set field1='$maxnum', field2='$thattime' where id=-2";
        mysqli_query($con, $statement);
    }

    return array(array(
        'sign' => strval($sign_num),
        'online' => strval($online_num),
        'maxnum' => strval($maxnum),
        'time' => date("Y-m-d", $thattime)
    ));
}

function jiekoufunc_sign_today($con, $params) {
    $date = isset($params['view']) ? $params['view'] : '';
    $time = strtotime($date . " 00:00:00");
    if ($time == false || $time == -1) $time = time();
    $year = date("Y", $time);
    $month = date("m", $time);
    $day = date("d", $time);
    $statement = "select username, hour, minute, second from capubbs.sign where year=$year && month=$month && day=$day order by hour, minute, second";
    $todays = mysqli_query($con, $statement);
    $infos = array();
    while (($res = mysqli_fetch_row($todays)) != null) {
        $infos[] = array(
            'username' => $res[0],
            'checkin_time' => sprintf('%02d:%02d:%02d', intval($res[1]), intval($res[2]), intval($res[3]))
        );
    }
    return $infos;
}

function jiekoufunc_sign_year($con) {
    $time = time();
    $year = date("Y", $time);
    $statement = "select * from capubbs.sign where year=$year order by month, day";
    $results = mysqli_query($con, $statement);
    $datas = array();
    while (($res = mysqli_fetch_array($results)) != null) {
        $m = intval($res['month']);
        if ($m < 10) $m = "0" . $m;
        $date = $res['year'] . "-" . $m;
        $d = intval($res['day']);
        if (!isset($datas[$date])) $datas[$date] = array();
        if (!isset($datas[$date][$d])) $datas[$date][$d] = 0;
        $datas[$date][$d] = intval($datas[$date][$d]) + 1;
    }
    $infos = array();
    foreach ($datas as $key => $value) {
        $info = array('month' => $key);
        $y = intval(substr($key, 0, 4));
        $m = intval(substr($key, 5, 2));
        $data_items = array();
        for ($i = 1; $i <= jiekoufunc_getdays($y, $m); $i++) {
            $x = 0;
            if (isset($value[$i])) $x = $value[$i];
            $data_items[] = array('day' => $i, 'number' => $x);
        }
        $info['data'] = $data_items;
        $infos[] = $info;
    }
    return $infos;
}

function jiekoufunc_sign_user($con) {
    $statement = "select username,sign from capubbs.userinfo order by sign desc,username limit 0,100";
    $results = mysqli_query($con, $statement);
    $infos = array();
    $i = 1;
    $j = 1;
    $last = 0;
    while (($res = mysqli_fetch_row($results)) != null) {
        $username = $res[0];
        $sign = intval($res[1]);
        if ($sign != $last) $j = $i;
        $infos[] = array('number' => strval($j), 'username' => $username, 'times' => strval($sign));
        $last = $sign;
        $i++;
    }
    return $infos;
}

function jiekoufunc_viewonline($con) {
    $nowtime = time();
    $statement = "select username, nowboard, tokentime, lastip, onlinetype, logininfo from userinfo where $nowtime<=tokentime+600";
    $result = mysqli_query($con, $statement);
    $infos = array();
    while ($res = mysqli_fetch_array($result)) {
        $info = array();
        foreach ($res as $key => $value) {
            if (is_long($key)) continue;
            $info[$key] = $value;
        }
        $infos[] = $info;
    }
    return $infos;
}

function jiekoufunc_attachinfo($con, $id, $token) {
    $statement = "select * from attachments where id=$id limit 1";
    $result = mysqli_query($con, $statement);
    $ainfo = mysqli_fetch_array($result);
    $user = jiekoufunc_token2user($con, $token);
    $isAuthor = false;
    if ($user) {
        $username = $user['username'];
        if ($username == $ainfo['uploader']) {
            $isAuthor = true;
        }
    }
    if ($ainfo) {
        $info = array('exist' => 'YES', 'isAuthor' => jiekoufunc_packBool($isAuthor));
        foreach ($ainfo as $key => $value) {
            if (is_long($key)) continue;
            $info[$key] = $value;
        }
        return array($info);
    } else {
        return array(array('exist' => 'NO'));
    }
}

function jiekoufunc_unusedattachinfo($con, $token) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return array(array('code' => '1'));
    }
    $username = $user['username'];
    $statement = "select * from attachments where uploader='$username' and ref=0";
    $result = mysqli_query($con, $statement);
    $infos = array();
    $infos[] = array('code' => '0');
    while ($ainfo = mysqli_fetch_array($result)) {
        $info = array();
        foreach ($ainfo as $key => $value) {
            if (is_long($key)) continue;
            $info[$key] = $value;
        }
        $infos[] = $info;
    }
    return $infos;
}

function jiekoufunc_searchByKeyword($con, $keyword, $token, $type, $bid, $params) {
    if ($type === 'user') {
        // Fuzzy username lookup for the new forum; only public profile columns are returned.
        $term = trim(strval($keyword));
        if ($term === '') {
            return array();
        }
        $exact = mysqli_real_escape_string($con, $term);
        $literal = mysqli_real_escape_string($con, addcslashes($term, '\\%_'));
        $statement = "select username,icon,intro,post,reply,star,regdate from userinfo"
            . " where username like '%$literal%'"
            . " order by case when username='$exact' then 0 when username like '$literal%' then 1 else 2 end,"
            . " (post+reply) desc, username asc limit 100";
        return jiekoufunc_view_bbs_array($con, $statement);
    }
    // The new forum opts in; legacy callers retain whole-phrase matching.
    $keywords = array($keyword);
    if (isset($params['mode']) && $params['mode'] === 'forum') {
        $terms = preg_split('/[\s\p{Z}\x{FEFF}]+/u', $keyword, -1, PREG_SPLIT_NO_EMPTY);
        if ($terms !== false) {
            $keywords = $terms ? array_unique($terms) : array('');
        }
    }
    $column = $type === 'post' ? 'text' : 'title';
    $conditions = array();
    foreach ($keywords as $term) {
        $term = mysqli_real_escape_string($con, $term);
        $conditions[] = "$column like '%$term%'";
    }
    $keyword_condition = implode(' and ', $conditions);
    $starttime = isset($params['starttime']) ? mysqli_real_escape_string($con, $params['starttime']) : '';
    $endtime = isset($params['endtime']) ? mysqli_real_escape_string($con, $params['endtime']) : '';
    $author = isset($params['author']) ? mysqli_real_escape_string($con, $params['author']) : '';
    $start = strtotime($starttime . " 00:00:00");
    $end = strtotime($endtime . " 23:59:59");
    if ($start == false || $start == -1) {
        $start = strtotime("2001-01-01 00:00:00");
    }
    if ($end == false || $end == -1) {
        $end = time();
    }
    if ($bid == -1)
        $bid_str = "  ";
    else
        $bid_str = " bid=$bid and ";
    if ($type == "thread") {
        if ($author == "")
            $statement = "select title,bid,tid,author,replytime from posts where $bid_str replytime>=$start && replytime<=$end and pid=1 and $keyword_condition order by replytime desc limit 100";
        else
            $statement = "select title,bid,tid,author,replytime from posts where $bid_str replytime>=$start && replytime<=$end and pid=1 and author='$author' and $keyword_condition order by replytime desc limit 100";
    } elseif ($type == "post") {
        if ($author == "")
            $statement = "select title,bid,tid,pid,author,updatetime from posts where $bid_str updatetime>=$start && updatetime<=$end and $keyword_condition order by updatetime desc limit 100";
        else
            $statement = "select title,bid,tid,pid,author,updatetime from posts where $bid_str updatetime>=$start && updatetime<=$end and author='$author' and $keyword_condition order by updatetime desc limit 100";
    } else {
        return jiekoufunc_report('6', '缺少搜索类型参数（thread 或 post）');
    }
    return jiekoufunc_view_bbs_array($con, $statement);
}

function jiekoufunc_editpreview($con, $token, $bid, $tid, $pid) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return jiekoufunc_report('1', '尚未登录');
    }
    $statement = "select * from posts where bid=$bid and tid=$tid and pid=$pid limit 1";
    $result = mysqli_query($con, $statement);
    $info = mysqli_fetch_array($result);
    if (!$info) {
        return jiekoufunc_report('4', '贴子不存在');
    }
    if ($info['author'] != $user['username']) {
        $rights = jiekoufunc_getrights($con, $bid, $token);
        if ($rights[0] < 1) {
            return jiekoufunc_report('2', '无权编辑');
        }
    }
    $infos = array();
    $infos[] = array('code' => '0');
    // user info
    $user_info = array();
    foreach ($user as $key => $value) {
        if (is_long($key)) continue;
        if ($key == "password") continue;
        if ($key == "token") continue;
        if ($key == "tokentime") continue;
        if ($key == "lastpost") continue;
        if ($key == "nowboard") continue;
        $user_info[$key] = $value;
    }
    $infos[] = $user_info;
    // post info
    $post_info = array();
    foreach ($info as $key => $value) {
        if (is_long($key)) continue;
        $post_info[$key] = $value;
    }
    $infos[] = $post_info;
    return $infos;
}

function jiekoufunc_currentUserInfo($con, $token, $params = array()) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return array(array());
    }
    $include_tags = isset($params['tag']) ? intval($params['tag']) : 0;
    return jiekoufunc_view_user_array($con, $user['username'], $user['username'], $include_tags);
}

function jiekoufunc_msg($con, $token, $type, $params) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return array(array('code' => '1', 'msg' => '尚未登录'));
    }
    $username = mysqli_real_escape_string($con, $user['username']);
    // Opt-in protocol for the new forum. Legacy callers continue below unchanged.
    if (isset($params['mode']) && $params['mode'] === 'forum') {
        $rows = array();
        $changed = false;
        if ($type === 'system') {
            $page = max(1, isset($params['p']) ? intval($params['p']) : 1);
            $start = ($page - 1) * 10;
            // Reading a page never marks notifications read or reorders them by read state.
            $result = mysqli_query($con, "select * from messages where receiver='$username' and sender='system' order by time desc,id desc limit $start,10");
            while ($one = mysqli_fetch_array($result)) {
                $msgtype = $one['text'];
                $title = $one['rmsg'];
                if (!in_array($msgtype, array('reply', 'at', 'replylzl', 'replylzlreply', 'quote'), true)) {
                    $title = $msgtype;
                    $msgtype = 'plain';
                }
                $rpid = intval($one['rpid']);
                $thread_page = ceil($rpid / 12);
                $rows[] = array(
                    'id' => strval($one['id']), 'username' => $one['ruser'],
                    'type' => $msgtype, 'title' => $title,
                    'url' => '/bbs/content/?bid=' . $one['rbid'] . '&tid=' . $one['rtid'] . "&p=$thread_page#$rpid",
                    'time' => strval($one['time']), 'hasread' => strval($one['hasread'])
                );
            }
        } elseif ($type === 'private') {
            // Aggregate numerically: GROUP_CONCAT can truncate long conversations.
            $result = mysqli_query($con, "select peer, max(time) as latest, sum(unread) as unread, count(*) as total from (
                select sender as peer,time,(hasread=0) as unread from messages where receiver='$username' and sender!='system'
                union all
                select receiver as peer,time,0 as unread from messages where sender='$username' and receiver!='$username'
            ) as conversations group by peer order by latest desc,peer");
            while ($one = mysqli_fetch_array($result)) {
                $peer = mysqli_real_escape_string($con, $one['peer']);
                $last = mysqli_fetch_array(mysqli_query($con, "select text,time from messages where (receiver='$username' and sender='$peer') or (receiver='$peer' and sender='$username') order by time desc,id desc limit 1"));
                $rows[] = array('username' => $one['peer'], 'text' => $last['text'],
                    'time' => strval($last['time']), 'number' => strval($one['unread']), 'totalnum' => strval($one['total']));
            }
        } elseif ($type === 'chat') {
            $to = isset($params['to']) ? trim($params['to']) : '';
            if ($to === '' || strcasecmp($to, 'system') === 0) return jiekoufunc_report('4', '请选择私信对象');
            $to = mysqli_real_escape_string($con, $to);
            $result = mysqli_query($con, "select * from messages where (receiver='$username' and sender='$to') or (sender='$username' and receiver='$to') order by time,id");
            $last_message_id = 0;
            while ($one = mysqli_fetch_array($result)) {
                $last_message_id = max($last_message_id, intval($one['id']));
                $rows[] = array('type' => $one['sender'] === $user['username'] ? 'send' : 'get',
                    'text' => $one['text'], 'time' => strval($one['time']));
            }
            // Do not consume a message arriving after the SELECT.
            mysqli_query($con, "update messages set hasread=1 where receiver='$username' and sender='$to' and hasread=0 and id<=$last_message_id");
            $changed = true;
        } elseif ($type === 'read') {
            $category = isset($params['category']) ? $params['category'] : '';
            $id = isset($params['message_id']) ? intval($params['message_id']) : 0;
            if ($id > 0) {
                $scope = "sender='system' and id=$id";
            } elseif ($category === 'replies') {
                $scope = "sender='system'";
            } elseif ($category === 'direct') {
                $scope = "sender!='system'";
            } else {
                return jiekoufunc_report('4', '请选择消息');
            }
            mysqli_query($con, "update messages set hasread=1 where receiver='$username' and hasread=0 and $scope");
            $changed = true;
        } elseif ($type !== 'count') {
            return jiekoufunc_report('4', '消息类型错误');
        }
        $counts = mysqli_fetch_array(mysqli_query($con, "select coalesce(sum(sender='system'),0) as replies, coalesce(sum(sender!='system'),0) as direct from messages where receiver='$username' and hasread=0"));
        $replies = intval($counts['replies']);
        $direct = intval($counts['direct']);
        if ($changed) {
            mysqli_query($con, "update userinfo set newmsg=(select count(*) from messages where receiver='$username' and hasread=0) where username='$username' limit 1");
        }
        return array(array('code' => '0'), array('rows' => $rows,
            'unread' => array('replies' => $replies, 'direct' => $direct, 'total' => $replies + $direct)));
    }
    $p = isset($params['p']) ? $params['p'] : '';

    $result = mysqli_fetch_array(mysqli_query($con, "select count(1) as c from messages where receiver='$username' and sender='system' and hasread=0"));
    $sysmsg = $result['c'];
    $result = mysqli_fetch_array(mysqli_query($con, "select count(1) as c from messages where receiver='$username' and sender='system'"));
    $systotal = $result['c'];
    if (isset($params['to']) && $params['to']) {
        $to = $params['to'];
        $statement = "select count(1) as c from messages where receiver='$username' and sender!='system' and sender!='$to' and hasread=0";
    } else {
        $statement = "select count(1) as c from messages where receiver='$username' and sender!='system' and hasread=0";
    }
    $result = mysqli_fetch_array(mysqli_query($con, $statement));
    $prvmsg = $result['c'];

    $infos = array();
    $infos[] = array('code' => '0', 'sysmsg' => strval($sysmsg), 'prvmsg' => strval($prvmsg), 'systotal' => strval($systotal));

    if ($type == "system") {
        if ($p < 1) $p = 1;
        $limit = 10;
        $start = $limit * ($p - 1);
        $result = mysqli_query($con, "select * from messages where receiver='$username' and sender='system' order by hasread,time desc limit $start,$limit");
        while (($one = mysqli_fetch_array($result)) != null) {
            $username2 = $one['ruser'];
            $msgtype = $one['text'];
            $title = $one['rmsg'];
            if ($msgtype != "reply" && $msgtype != "at" && $msgtype != "replylzl" && $msgtype != "replylzlreply" && $msgtype != "quote") {
                $title = $msgtype;
                $msgtype = "plain";
            }
            $rpid = intval($one['rpid']);
            $page = ceil($rpid / 12);
            $url = "/bbs/content/?bid=" . $one['rbid'] . "&tid=" . $one['rtid'] . "&p=$page#$rpid";
            $msgtime = $one['time'];
            $hasread = $one['hasread'];
            $infos[] = array(
                'username' => $username2, 'type' => $msgtype, 'title' => $title,
                'url' => $url, 'time' => strval($msgtime), 'hasread' => strval($hasread)
            );
        }
        mysqli_query($con, "update messages set hasread=1 where receiver='$username' and sender='system' and hasread=0");
    } elseif ($type == "private") {
        $ans = array();
        $senders = array();
        $result = mysqli_query($con, "select sender,group_concat(time order by time desc),group_concat(hasread) from messages where receiver='$username' and sender!='system' group by sender order by hasread,time desc");
        while ($one = mysqli_fetch_array($result)) {
            array_push($ans, $one);
            array_push($senders, $one[0]);
        }
        $senderarea = "(";
        for ($i = 0; $i < count($senders); $i++) {
            $senderarea = $senderarea . "'" . $senders[$i] . "',";
        }
        $senderarea = substr($senderarea, 0, strlen($senderarea) - 1) . ")";
        if (count($senders) == 0) {
            $statement = "select receiver,group_concat(time order by time desc) from messages where sender='$username' group by receiver order by hasread,time desc";
        } else {
            $statement = "select receiver,group_concat(time order by time desc) from messages where sender='$username' and receiver not in $senderarea group by receiver order by hasread,time desc";
        }
        $result = mysqli_query($con, $statement);
        while ($one = mysqli_fetch_array($result)) {
            $ans[] = $one;
        }
        for ($i = 0; $i < count($ans); $i++) {
            $times = $ans[$i][1];
            $times = explode(",", $times);
            $ans[$i][1] = $times[0];
        }
        usort($ans, "jiekoufunc_comp");
        for ($i = 0; $i < count($ans); $i++) {
            $one = $ans[$i];
            $sender = $one[0];
            if (empty($one[2]) && $one[2] !== "0") {
                $hasread = "";
            } else {
                $hasread = $one[2];
            }
            $number = substr_count($hasread, "0");
            $textresult = mysqli_fetch_array(mysqli_query($con, "select text,time from messages where (receiver='$username' and sender='$sender') or (receiver='$sender' and sender='$username') order by time desc limit 1"));
            $text = $textresult[0];
            $msgtime = $textresult[1];
            $shrink = isset($params['shrink']) ? $params['shrink'] : '';
            if ($shrink != "no" && mb_strlen($text, "utf-8") > 30) {
                $text = mb_substr($text, 0, 30, "utf-8") . "......";
            }
            $tresult = mysqli_fetch_array(mysqli_query($con, "select count(1) as c from messages where (receiver='$username' and sender='$sender') or (receiver='$sender' and sender='$username')"));
            $totalnum = $tresult['c'];
            $infos[] = array(
                'username' => $sender, 'text' => $text, 'time' => strval($msgtime),
                'number' => strval($number), 'totalnum' => strval($totalnum)
            );
        }
    } elseif ($type == "chat") {
        $to = isset($params['to']) ? $params['to'] : '';
        $result = mysqli_query($con, "select * from messages where (receiver='$username' and sender='$to') or (sender='$username' and receiver='$to') order by time");
        while ($one = mysqli_fetch_array($result)) {
            $atype = $one['sender'] == $username ? "send" : "get";
            $text = $one['text'];
            $msgtime = $one['time'];
            $infos[] = array('type' => $atype, 'text' => $text, 'time' => strval($msgtime));
        }
        mysqli_query($con, "update messages set hasread=1 where receiver='$username' and sender='$to' and hasread=0");
    }
    $result = mysqli_fetch_array(mysqli_query($con, "select count(1) as c from messages where hasread=0 and receiver='$username'"));
    $num = $result['c'];
    mysqli_query($con, "update userinfo set newmsg=$num where username='$username' limit 1");
    return $infos;
}

// ============================================================================
//  Business functions — Authentication
// ============================================================================

function jiekoufunc_login($con, $username_raw, $password, $ip, $params) {
    if (isset($params['md5']) && $params['md5'] == "yes") $password = md5($password);
    $username = mysqli_real_escape_string($con, $username_raw);
    $statement = "select password from userinfo where username='$username'";
    $results = mysqli_query($con, $statement);
    if (mysqli_num_rows($results) == 0) {
        return array(array('code' => '1', 'msg' => '用户不存在。'));
    }
    $res = mysqli_fetch_array($results);
    $psd = $res[0];
    if (strtoupper($psd) != strtoupper($password)) {
        return array(array('code' => '2', 'msg' => '密码错误。'));
    }
    $nowtime = time();
    $statement = "select token from userinfo where username='$username' && $nowtime<=tokentime+{$GLOBALS['validtime']}";
    $results = mysqli_query($con, $statement);
    $token = md5($username . $nowtime);
    if (mysqli_num_rows($results) != 0) {
        $res2 = mysqli_fetch_array($results);
        if (!is_null($res2[0]) && $res2[0] != '') {
            $token = $res2[0];
        }
    }
    $today = date("Y-m-d");
    $onlinetype = isset($params['onlinetype']) ? mysqli_real_escape_string($con, $params['onlinetype']) : '';
    $browser = isset($params['browser']) ? mysqli_real_escape_string($con, $params['browser']) : '';
    $system_str = isset($params['system']) ? mysqli_real_escape_string($con, $params['system']) : '';
    $logininfo = "";
    if ($onlinetype == "web") $logininfo = $browser;
    if ($onlinetype == "android" || $onlinetype == "ios") $logininfo = $system_str;

    if ($ip != "")
        $statement = "update userinfo set tokentime=$nowtime, token='$token', nowboard=null, lastip='$ip',lastdate='$today',onlinetype='$onlinetype',logininfo='$logininfo' where username='$username'";
    else
        $statement = "update userinfo set tokentime=$nowtime, token='$token', nowboard=null, lastdate='$today',onlinetype='$onlinetype',logininfo='$logininfo' where username='$username'";
    mysqli_query($con, $statement);

    jiekoufunc_auto_sign($con, $username_raw);

    return array(array('code' => '0', 'username' => $username, 'token' => $token));
}

function jiekoufunc_auto_sign($con, $username) {
    // Resolve the stored spelling so case/collation-equivalent logins share a lock.
    $username = mysqli_real_escape_string($con, $username);
    $result = mysqli_query($con, "select username from capubbs.userinfo where username='$username' limit 1");
    if (!$result) return;
    $user = mysqli_fetch_row($result);
    if (!$user) return;
    $lock_name = 'capubbs_sign_' . sha1($user[0]);
    $username = mysqli_real_escape_string($con, $user[0]);

    // A busy/unavailable lock skips this attempt; a later request can sign in.
    try {
        $result = mysqli_query($con, "select GET_LOCK('$lock_name', 1)");
    } catch (Exception $error) {
        return;
    }
    if (!$result) return;
    $lock = mysqli_fetch_row($result);
    if (!$lock || intval($lock[0]) !== 1) return;

    try {
        $time = time();
        $year = date("Y", $time);
        $month = date("m", $time);
        $day = date("d", $time);
        $statement = "select * from capubbs.sign where year=$year && month=$month && day=$day && username='$username'";
        $result = mysqli_query($con, $statement);
        if (!$result || mysqli_num_rows($result) > 0) return;

        $hour = date("H", $time);
        $minute = date("i", $time);
        $second = date("s", $time);
        $week = date("N", $time);
        $statement = "insert into capubbs.sign values ($year,$month,$day,$hour,$minute,$second,$week,'$username')";
        if (mysqli_query($con, $statement) && mysqli_affected_rows($con) === 1) {
            $statement = "update capubbs.userinfo set sign=sign+1 where username='$username'";
            mysqli_query($con, $statement);
        }
    } finally {
        mysqli_query($con, "select RELEASE_LOCK('$lock_name')");
    }
}

function jiekoufunc_logout($con, $token, $ip) {
    $today = date("Y-m-d");
    $statement = "update userinfo set nowboard=null, lastip='$ip',lastdate='$today' where token='$token'";
    mysqli_query($con, $statement);
    return array(array('code' => '0'));
}

function jiekoufunc_register($con, $ip, $params) {
    $username_raw = isset($params['username']) ? $params['username'] : '';
    if (empty(trim($username_raw))) {
        return array(array('code' => '1', 'msg' => '用户名不能为空。'));
    }
    $username = mysqli_real_escape_string($con, $username_raw);
    $statement = "select * from userinfo where username='$username'";
    if (mysqli_num_rows(mysqli_query($con, $statement)) > 0) {
        return array(array('code' => '1', 'msg' => '用户已存在。'));
    }

    $password = isset($params['password']) ? mysqli_real_escape_string($con, $params['password']) : '';
    if (isset($params['md5']) && $params['md5'] == "yes") $password = md5($password);
    $sex = isset($params['sex']) ? mysqli_real_escape_string($con, $params['sex']) : '';
    $icon = isset($params['icon']) ? mysqli_real_escape_string($con, $params['icon']) : '';
    $qq_val = isset($params['qq']) ? intval($params['qq']) : 0;
    $mail_raw = isset($params['mail']) ? $params['mail'] : '';
    $intro_raw = isset($params['intro']) ? $params['intro'] : '';
    $place_raw = isset($params['place']) ? $params['place'] : '';
    $hobby_raw = isset($params['hobby']) ? $params['hobby'] : '';
    $sig1_raw = isset($params['sig1']) ? sanitize_xml($params['sig1']) : '';
    $sig2_raw = isset($params['sig2']) ? sanitize_xml($params['sig2']) : '';
    $sig3_raw = isset($params['sig3']) ? sanitize_xml($params['sig3']) : '';
    $sig1_type_raw = isset($params['sig1_type']) ? $params['sig1_type'] : 'null';
    $sig2_type_raw = isset($params['sig2_type']) ? $params['sig2_type'] : 'null';
    $sig3_type_raw = isset($params['sig3_type']) ? $params['sig3_type'] : 'null';
    $time = time();
    $date = date("Y-m-d");
    $token = md5($username . $time);
    $sig1 = mysqli_real_escape_string($con, $sig1_raw);
    $sig2 = mysqli_real_escape_string($con, $sig2_raw);
    $sig3 = mysqli_real_escape_string($con, $sig3_raw);
    $sig1_type = mysqli_real_escape_string($con, $sig1_type_raw);
    $sig2_type = mysqli_real_escape_string($con, $sig2_type_raw);
    $sig3_type = mysqli_real_escape_string($con, $sig3_type_raw);
    $place = mysqli_real_escape_string($con, sanitize_xml($place_raw));
    $hobby = mysqli_real_escape_string($con, sanitize_xml($hobby_raw));
    $intro = mysqli_real_escape_string($con, sanitize_xml($intro_raw));
    $mail = mysqli_real_escape_string($con, sanitize_xml(trim($mail_raw)));

    // PKU 邮箱域名校验 + 验证码校验（受开关控制）
    if (CAPUBBS_ENABLE_EMAIL_VERIFY) {
        if (!jiekoufunc_is_pku_email(trim($mail_raw))) {
            return array(array('code' => strval(ApiError::INVALID_EMAIL_DOMAIN),
                'msg' => '仅支持 学号@*.pku.edu.cn 或 学号@bjmu.edu.cn（学号为10位数字）。'));
        }

        $verify_code = isset($params['verify_code']) ? $params['verify_code'] : '';
        if (empty($verify_code)) {
            return array(array('code' => strval(ApiError::MISSING_FIELD),
                'msg' => '请先验证邮箱，输入邮件中的验证码。'));
        }

        $code_esc = mysqli_real_escape_string($con, $verify_code);
        // $mail 已在 line ~711 被 escape，这里直接用于 SQL 查询
        $mail_esc = $mail;
        $vresult = mysqli_fetch_array(mysqli_query($con,
            "SELECT * FROM email_verification
             WHERE email='$mail_esc' AND code='$code_esc' AND type='register'
             AND used=0 ORDER BY id DESC LIMIT 1"));

        if (!$vresult) {
            return array(array('code' => strval(ApiError::VERIFY_CODE_INVALID),
                'msg' => '验证码无效，请重新获取。'));
        }

        if (intval($vresult['expires_at']) < time()) {
            return array(array('code' => strval(ApiError::VERIFY_CODE_EXPIRED),
                'msg' => '验证码已过期，请重新获取。'));
        }

        // 标记验证码为已使用
        mysqli_query($con, "UPDATE email_verification SET used=1 WHERE id=" . intval($vresult['id']));
    }

    $onlinetype = isset($params['onlinetype']) ? mysqli_real_escape_string($con, $params['onlinetype']) : '';
    $browser = isset($params['browser']) ? mysqli_real_escape_string($con, $params['browser']) : '';
    $system_val = isset($params['system']) ? mysqli_real_escape_string($con, $params['system']) : '';
    $logininfo = "";
    if ($onlinetype == "web") $logininfo = $browser;
    if ($onlinetype == "android" || $onlinetype == "ios") $logininfo = $system_val;

    $verified_val = (CAPUBBS_ENABLE_EMAIL_VERIFY) ? 1 : 0;
    $statement = "insert into userinfo values ('$username','$password','$token',$time,'$sex','$icon','$intro','$sig1','$sig2','$sig3','$hobby','$qq_val','$mail'," .
        "'$place','$date','$date','$ip',1,0,0,0,0,0,0,0,0,NULL,NULL,'$onlinetype','$logininfo',null,null,null,null,null,null,null,$verified_val,0)";
    mysqli_query($con, $statement);
    $error = mysqli_errno($con);
    if ($error != 0) {
        return array(array('code' => strval($error), 'msg' => mysqli_error($con)));
    }
    $sig_type_vals = array(1 => $sig1_type, 2 => $sig2_type, 3 => $sig3_type);
    $sig_vals = array(1 => $sig1, 2 => $sig2, 3 => $sig3);
    $upsert_err = upsert_user_sigs($con, $username, $sig_vals, $sig_type_vals);
    if ($upsert_err !== null) {
        return array(array('code' => '1', 'msg' => '保存签名档失败: ' . $upsert_err));
    }
    return array(array('code' => '0', 'username' => $username, 'token' => $token));
}

require_once __DIR__ . '/jiekoufunc_thread.php';

function jiekoufunc_sendmsg($con, $token, $to, $text) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return jiekoufunc_report('1', '尚未登录');
    }
    $sender = $user['username'];
    $text = mysqli_real_escape_string($con, $text);
    $to_esc = mysqli_real_escape_string($con, $to);
    $statement = "select username from userinfo where username='$to_esc'";
    if (!mysqli_fetch_array(mysqli_query($con, $statement))) {
        return jiekoufunc_report('3', '留言的对象不存在！');
    }
    if (jiekoufunc_insertmsg($con, $sender, $to_esc, $text, 0, 0, 0, "", "")) {
        return jiekoufunc_report('0', 'success');
    } else {
        return jiekoufunc_report('4', 'Database Error');
    }
}

function jiekoufunc_boardcast($con, $token, $text) {
    $rights = jiekoufunc_getrights($con, 1, $token);
    $rights_val = intval($rights[3]);
    if ($rights_val != 4) {
        return array(array('code' => '1', 'msg' => '权限不足'));
    }
    $statement = "select username from userinfo";
    $results = mysqli_query($con, $statement);
    $text = mysqli_real_escape_string($con, $text);
    while ($res = mysqli_fetch_row($results)) {
        $user = $res[0];
        $tmptext = "尊敬的 " . $user . " 用户您好，" . $text;
        jiekoufunc_insertmsg($con, "admin", $user, $tmptext, 0, 0, 0, "", "");
    }
    return array(array('code' => '0'));
}

function jiekoufunc_news($con, $token, $params) {
    if (!is_string($token) || preg_match('/^[a-z0-9_-]{1,256}$/iD', $token) !== 1) {
        return array(array('code' => '-1', 'msg' => '您的权限不足！'));
    }
    $a = jiekoufunc_getrights($con, 0, $token);
    if (intval($a[3]) < 3) {
        return array(array('code' => '-1', 'msg' => '您的权限不足！'));
    }
    $method = isset($params['method']) ? $params['method'] : '';
    if ($method == "delete") {
        $newstime = isset($params['time']) ? mysqli_real_escape_string($con, $params['time']) : '';
        mysqli_query($con, "delete from capubbs.mainpage where id=1 && field3='$newstime'");
        mysqli_query($con, "alter table capubbs.mainpage order by number");
        return array(array('code' => '0'));
    } elseif ($method == "add") {
        $title = isset($params['text']) ? mysqli_real_escape_string($con, $params['text']) : '';
        $url_raw = isset($params['url']) ? $params['url'] : '';
        $url = mysqli_real_escape_string($con, $url_raw);
        if (strlen($title) == 0) {
            return array(array('code' => '-1', 'msg' => '您未填写公告内容！'));
        }
        if (strlen($url) == 0) {
            $url = "javascript:void(0)";
        }
        $newstime = time();
        mysqli_query($con, "insert into capubbs.mainpage values (null,1,'$title','$url','$newstime','','')");
        mysqli_query($con, "alter table capubbs.mainpage order by number");
        return array(array('code' => '0'));
    } else {
        return array(array('code' => '-1', 'msg' => '错误操作！'));
    }
}

function jiekoufunc_attach($con, $token, $path, $filename) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) return jiekoufunc_report('3', "unauthorized");
    $user_name = mysqli_real_escape_string($con, $user['username']);
    if (strstr($path, "'") != "") {
        return jiekoufunc_report('1', "illegal");
    }
    $filename = str_replace("&", "&amp;", $filename);
    $filename = mysqli_real_escape_string($con, $filename);
    $fullpath = $GLOBALS['attachroot'] . $path;
    if (!file_exists($fullpath)) {
        return jiekoufunc_report('2', "error: file not found");
    }
    $size = (int)filesize($fullpath);
    $statement = "insert into attachments (name,path,size,uploader,price,auth,time) values('$filename','$path',$size,'$user_name',0,0," . time() . ")";
    mysqli_query($con, $statement);
    if (!mysqli_error($con)) return jiekoufunc_report('0', mysqli_insert_id($con));
    else return jiekoufunc_report('2', "error:" . mysqli_error($con));
}

function jiekoufunc_attachdl($con, $token, $id) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) return jiekoufunc_report('3', "unauthorized");
    if (!jiekoufunc_islegal($id)) {
        return jiekoufunc_report('1', "illegal");
    }
    $statement = "select * from attachments where id=$id limit 1";
    $result = mysqli_query($con, $statement);
    $ainfo = mysqli_fetch_array($result);
    if (!$ainfo) return jiekoufunc_report('6', "attachment not found");
    $statement = "update attachments set count=count+1 where id=$id limit 1";
    mysqli_query($con, $statement);
    return array(array('code' => '0', 'aid' => strval($id), 'path' => $ainfo['path'], 'name' => $ainfo['name']));
}

function jiekoufunc_delattach($con, $token, $id) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return array(array('code' => '1', 'msg' => '超时，请重新登录。'));
    }
    $username = $user['username'];
    $statement = "select * from attachments where id=$id limit 1";
    $result = mysqli_query($con, $statement);
    $ainfo = mysqli_fetch_array($result);
    if (!$ainfo) {
        return array(array('code' => '6', 'msg' => '找不到该附件'));
    }
    if ($ainfo['uploader'] != $username) {
        return array(array('code' => '2', 'msg' => '无权删除'));
    }
    if ($ainfo['path']) {
        if (!file_exists($GLOBALS['attachroot'] . $ainfo['path']) || true) {
            $statement = "update attachments set uploader=concat(uploader, '|删除') where id=$id limit 1";
            mysqli_query($con, $statement);
            if (!mysqli_error($con)) {
                return array(array('code' => '0'));
            } else {
                return array(array('code' => '3', 'msg' => mysqli_error($con)));
            }
        } else {
            return array(array('code' => '4', 'msg' => '无法删除附件'));
        }
    } else {
        return array(array('code' => '5', 'msg' => '数据库错误'));
    }
}

function jiekoufunc_updatetokentime($con, $token, $ip) {
    $ip_esc = mysqli_real_escape_string($con, $ip);
    $time = time();
    $statement = "select username from userinfo where token='$token' && $time<=tokentime+{$GLOBALS['validtime']}";
    $results = mysqli_query($con, $statement);
    if (mysqli_num_rows($results) == 0) {
        return array(array('code' => '1', 'msg' => '超时，请重新登录。'));
    }
    $res = mysqli_fetch_array($results);
    $username = $res[0];
    if ($ip != "") $statement = "update userinfo set tokentime=$time, lastip='$ip_esc' where username='$username'";
    else $statement = "update userinfo set tokentime=$time where username='$username'";
    mysqli_query($con, $statement);
    return array(array('code' => '0', 'username' => $username));
}

function jiekoufunc_edituser($con, $token, $ip, $params) {
    $time = time();
    $a = jiekoufunc_token2user($con, $token);
    if (!$a) {
        return array(array('code' => '1', 'msg' => '超时，请重新登录。'));
    }
    $username = $a['username'];
    $username_esc = mysqli_real_escape_string($con, $username);
    $display_tag_ids = null;
    if (array_key_exists('display_tag_ids', $params)) {
        if (is_array($params['display_tag_ids'])) {
            return jiekoufunc_report('14', '佩戴标签参数格式错误。');
        }
        $display_tag_ids = array();
        $raw_display_tag_ids = trim(strval($params['display_tag_ids']));
        if ($raw_display_tag_ids !== '') {
            $parts = preg_split('/[,\s]+/', $raw_display_tag_ids, -1, PREG_SPLIT_NO_EMPTY);
            foreach ($parts as $part) {
                if (!preg_match('/^\d+$/', $part) || intval($part) <= 0) {
                    return jiekoufunc_report('14', '佩戴标签参数格式错误。');
                }
                $tag_id = intval($part);
                if (!in_array($tag_id, $display_tag_ids, true)) {
                    $display_tag_ids[] = $tag_id;
                }
            }
        }
        if (count($display_tag_ids) > 2) {
            return jiekoufunc_report('14', '最多只能佩戴两个标签。');
        }
        $display_table_check = mysqli_query($con, "SELECT 1 FROM user_tag_displays LIMIT 1");
        if (!$display_table_check) {
            return jiekoufunc_report('8', '佩戴标签功能尚未完成数据库初始化。');
        }
        if (!empty($display_tag_ids)) {
            $owned_result = mysqli_query($con,
                "SELECT tag_id FROM user_tag_members
                 WHERE username='$username_esc' AND tag_id IN (" . implode(',', $display_tag_ids) . ")");
            if (!$owned_result || mysqli_num_rows($owned_result) !== count($display_tag_ids)) {
                return jiekoufunc_report('14', '只能佩戴自己拥有的标签。');
            }
        }
    }
    $sig1 = isset($params['sig1']) ? mysqli_real_escape_string($con, sanitize_xml($params['sig1'])) : '';
    $sig2 = isset($params['sig2']) ? mysqli_real_escape_string($con, sanitize_xml($params['sig2'])) : '';
    $sig3 = isset($params['sig3']) ? mysqli_real_escape_string($con, sanitize_xml($params['sig3'])) : '';
    $intro = isset($params['intro']) ? mysqli_real_escape_string($con, sanitize_xml($params['intro'])) : '';
    $mail = isset($params['mail']) ? mysqli_real_escape_string($con, sanitize_xml($params['mail'])) : '';
    $email_visible = isset($params['email_visible']) ? intval($params['email_visible']) : (isset($a['email_visible']) ? intval($a['email_visible']) : 0);
    $place = isset($params['place']) ? mysqli_real_escape_string($con, sanitize_xml($params['place'])) : '';
    $hobby = isset($params['hobby']) ? mysqli_real_escape_string($con, sanitize_xml($params['hobby'])) : '';
    $qq = isset($params['qq']) ? mysqli_real_escape_string($con, sanitize_xml($params['qq'])) : '';
    $icon = isset($params['icon']) ? mysqli_real_escape_string($con, sanitize_xml($params['icon'])) : '';
    $sex = isset($params['sex']) ? mysqli_real_escape_string($con, sanitize_xml($params['sex'])) : '';

    // 邮箱变更不再通过此表单提交，仅当 mail 与当前值相同时保留
    $current_mail = $a['mail'];
    if ($mail !== $current_mail) {
        $mail = $current_mail; // 跳过邮箱变更（通过验证流程完成）
    }

    $statement = "update userinfo set tokentime=$time, sex='$sex'," .
                 "lastip='$ip', icon='$icon', mail='$mail', email_visible=$email_visible, qq='$qq', intro='$intro', place='$place'," .
                 "hobby='$hobby', sig1='$sig1', sig2='$sig2', sig3='$sig3' where username='$username_esc'";
    mysqli_query($con, $statement);
    if (mysqli_error($con)) {
        return array(array('code' => '1', 'error' => mysqli_error($con)));
    }
    $sig1_type = isset($params['sig1_type']) ? $params['sig1_type'] : 'null';
    $sig2_type = isset($params['sig2_type']) ? $params['sig2_type'] : 'null';
    $sig3_type = isset($params['sig3_type']) ? $params['sig3_type'] : 'null';
    $sig_type_vals = array(1 => $sig1_type, 2 => $sig2_type, 3 => $sig3_type);
    $sig_vals = array(1 => $sig1, 2 => $sig2, 3 => $sig3);
    $upsert_err = upsert_user_sigs($con, $username_esc, $sig_vals, $sig_type_vals);
    if ($upsert_err !== null) {
        return array(array('code' => '1', 'error' => '保存签名档失败: ' . $upsert_err));
    }
    if ($display_tag_ids !== null) {
        mysqli_begin_transaction($con);
        if (!mysqli_query($con, "DELETE FROM user_tag_displays WHERE username='$username_esc'")) {
            mysqli_rollback($con);
            return jiekoufunc_report('8', '保存佩戴标签失败。');
        }
        foreach ($display_tag_ids as $index => $tag_id) {
            $display_order = $index + 1;
            if (!mysqli_query($con,
                "INSERT INTO user_tag_displays (username, tag_id, display_order)
                 VALUES ('$username_esc', $tag_id, $display_order)")) {
                mysqli_rollback($con);
                return jiekoufunc_report('8', '保存佩戴标签失败。');
            }
        }
        mysqli_commit($con);
    }
    return array(array('code' => '0', 'username' => $username));
}

function jiekoufunc_changepsd($con, $token, $params) {
    $nowtime = time();
    $statement = "select password from userinfo where token='$token' and $nowtime<=tokentime+{$GLOBALS['validtime']} limit 1";
    $result = mysqli_query($con, $statement);
    $result = mysqli_fetch_array($result);
    if (!$result) {
        return jiekoufunc_report('1', "会话超时，请重新<a href='../login'>登录</a>");
    }
    $oldpsd = isset($params['old']) ? $params['old'] : '';
    if (strtoupper($result['password']) != strtoupper($oldpsd)) {
        return jiekoufunc_report('2', '旧密码不正确，请重新输入');
    }
    $newpsd_raw = isset($params['new']) ? $params['new'] : '';
    $newpsd = mysqli_real_escape_string($con, $newpsd_raw);
    $newpsd = strtoupper($newpsd);

    $newtoken = md5($oldpsd . $nowtime);
    $statement = "update userinfo set password='$newpsd',token='$newtoken' where token='$token' limit 1";
    if (mysqli_query($con, $statement)) {
        return jiekoufunc_report('0', $newtoken);
    } else {
        return jiekoufunc_report('3', mysqli_error($con));
    }
}

function jiekoufunc_admin_reset_password($con, $token, $params) {
    $nowtime = time();
    if (!$token) {
        return jiekoufunc_report('1', '尚未登录');
    }
    $statement = "select username, rights from userinfo where token='$token' and $nowtime<=tokentime+{$GLOBALS['validtime']} limit 1";
    $result = mysqli_query($con, $statement);
    $caller = mysqli_fetch_array($result);
    if (!$caller) {
        return jiekoufunc_report('1', '会话超时，请重新登录');
    }
    if (intval($caller[1]) < 10) {
        return jiekoufunc_report('2', '权限不足：仅限 rights >= 10 的管理员操作');
    }

    $target_username = isset($params['target_username']) && !is_array($params['target_username']) ? strval($params['target_username']) : '';
    if (trim($target_username) === '') {
        return jiekoufunc_report('3', '参数错误：缺少目标用户名');
    }
    $safe_username = mysqli_real_escape_string($con, $target_username);

    $new_password = strtoupper(md5('123456'));
    $safe_password = mysqli_real_escape_string($con, $new_password);

    $new_token = md5($target_username . $nowtime);
    $safe_token = mysqli_real_escape_string($con, $new_token);

    $statement = "update userinfo set password='$safe_password', token='$safe_token', tokentime='$nowtime' where username='$safe_username' limit 1";
    error_log($statement);
    if (mysqli_query($con, $statement)) {
        if (mysqli_affected_rows($con) > 0) {
            return jiekoufunc_report('0', '密码已重置为 123456');
        } else {
            return jiekoufunc_report('4', '用户不存在');
        }
    } else {
        return jiekoufunc_report('5', mysqli_error($con));
    }
}

// ============================================================================
//  Favorite operations
// ============================================================================

function jiekoufunc_favorite_add($con, $token, $bid, $tid) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return array(array('code' => '-2', 'msg' => '请先登录'));
    }
    $username = mysqli_real_escape_string($con, $user['username']);
    $now = time();
    $statement = "insert into favorites (username, bid, tid, timestamp, last_read_time) values ('$username', $bid, $tid, $now, $now)";
    if (mysqli_query($con, $statement)) {
        return array(array('code' => '0', 'msg' => '收藏成功'));
    }
    if (mysqli_errno($con) == 1062) {
        return array(array('code' => '1', 'msg' => '已经收藏过了'));
    }
    return array(array('code' => '2', 'msg' => mysqli_error($con)));
}

function jiekoufunc_favorite_remove($con, $token, $bid, $tid) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return array(array('code' => '-2', 'msg' => '请先登录'));
    }
    $username = mysqli_real_escape_string($con, $user['username']);
    mysqli_query($con, "delete from favorites where username='$username' and bid=$bid and tid=$tid");
    return array(array('code' => '0', 'msg' => '已取消收藏'));
}

function jiekoufunc_favorite_list($con, $token, $params) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return array(array('code' => '-2', 'msg' => '请先登录'));
    }
    $username = mysqli_real_escape_string($con, $user['username']);
    $sort = isset($params['sort']) ? $params['sort'] : 'time';
    $limit_raw = isset($params['limit']) ? $params['limit'] : '';
    $limit_val = _parse_limit($limit_raw, 50);
    $limit_clause = ($limit_val === null) ? '' : " limit 0,$limit_val";

    if ($sort == 'custom') {
        $order = "order by f.sort_order, f.timestamp desc";
    } else {
        $order = "order by f.timestamp desc";
    }

    $statement = "select f.id, f.bid, f.tid, f.timestamp as fav_timestamp, f.sort_order,
        t.title, t.author, t.click, t.reply, t.timestamp, t.postdate
        from favorites f
        left join threads t on f.bid=t.bid and f.tid=t.tid
        where f.username='$username'
        $order$limit_clause";

    $results = mysqli_query($con, $statement);
    $infos = array();
    $infos[] = array('code' => '0');
    while ($res = mysqli_fetch_array($results, MYSQLI_ASSOC)) {
        $info = array();
        foreach ($res as $key => $value) {
            if (is_long($key)) continue;
            $info[$key] = $value;
        }
        $info['deleted'] = ($res['title'] === null) ? '1' : '0';
        $infos[] = $info;
    }
    return $infos;
}

function jiekoufunc_favorite_sort($con, $token, $bid, $tid, $params) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return array(array('code' => '-2', 'msg' => '请先登录'));
    }
    $username = mysqli_real_escape_string($con, $user['username']);
    $sort_order = isset($params['sort_order']) ? intval($params['sort_order']) : 0;
    mysqli_query($con, "update favorites set sort_order=$sort_order where username='$username' and bid=$bid and tid=$tid");
    return array(array('code' => '0'));
}

function jiekoufunc_favorite_count($con, $bid, $tid) {
    $result = mysqli_fetch_array(mysqli_query($con, "select count(*) as c from favorites where bid=$bid and tid=$tid"));
    return array(array('code' => '0', 'count' => strval($result['c'])));
}

function jiekoufunc_favorite_check($con, $token, $bid, $tid) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return array(array('code' => '0', 'favorited' => 'false'));
    }
    $username = mysqli_real_escape_string($con, $user['username']);
    $result = mysqli_query($con, "select 1 from favorites where username='$username' and bid=$bid and tid=$tid");
    $favorited = (mysqli_num_rows($result) > 0) ? 'true' : 'false';
    return array(array('code' => '0', 'favorited' => $favorited));
}

function jiekoufunc_calendar($con, $params = array()) {
    $full = isset($params['full']) && strval($params['full']) === '1';
    $start_date = isset($params['start_date']) ? trim(strval($params['start_date'])) : '';
    $end_date = isset($params['end_date']) ? trim(strval($params['end_date'])) : '';

    if (!$full && (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $start_date)
        || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $end_date))) {
        $current_year = intval(date('Y'));
        $start_date = ($current_year - 1) . '-01-01';
        $end_date = ($current_year + 1) . '-12-31';
    }

    $statement = "select * from capubbs.calendar";
    if (!$full) {
        $start_date = mysqli_real_escape_string($con, $start_date);
        $end_date = mysqli_real_escape_string($con, $end_date);
        $calendar_date = "STR_TO_DATE(CONCAT(year, '-', month, '-', day), '%Y-%c-%e')";
        $statement .= " where COALESCE(`end`, $calendar_date) >= '$start_date 00:00:00' and $calendar_date <= '$end_date'";
    }
    $statement .= " order by year, month, day, time";
    $results = mysqli_query($con, $statement);
    $infos = array();
    while ($res = mysqli_fetch_array($results)) {
        $infos[] = $res;
    }
    return $infos;
}

// ============================================================================
//  Trash / restore / edit-history system
// ============================================================================

// Get list of board IDs that a user moderates.
function _jiekoufunc_get_moderator_bids($con, $username) {
    $bids = array();
    $stmt = "select bid from boardinfo
             where m1='$username' or m2='$username' or m3='$username' or m4='$username'";
    $res = mysqli_query($con, $stmt);
    while ($row = mysqli_fetch_row($res)) {
        $bids[] = intval($row[0]);
    }
    return $bids;
}

// List trash items (deleted posts/threads). Board mods see their boards; admins (rights>=2) see all.
function jiekoufunc_trash_list($con, $token, $bid, $page, $limit, $type) {
    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return jiekoufunc_report('1', '尚未登录。');
    }
    $username = $user[0];
    $rights = intval($user[2]);
    $is_admin = ($rights >= 2);

    $page = max(1, intval($page ?: 1));
    $limit = max(1, min(100, intval($limit ?: 20)));
    $offset = ($page - 1) * $limit;

    // Build shared WHERE clause (same columns across both tables)
    $where = '';
    if ($bid > 0) {
        $where = "where bid=$bid";
    }
    if (!$is_admin) {
        $my_bids = _jiekoufunc_get_moderator_bids($con, $username);
        if (empty($my_bids)) $my_bids = array(-1);
        $bid_list = implode(',', $my_bids);
        $where .= ($where ? ' and' : 'where') . " bid in ($bid_list)";
    }

    // Build UNION ALL subqueries with common columns
    $parts = array();
    if ($type == 'all' || $type == 'post') {
        $parts[] = "select trash_id, bid, tid, pid, fid, title, text, author, deleter, deletetime, 'post' as trash_type from trash_posts $where";
    }
    if ($type == 'all' || $type == 'thread') {
        $parts[] = "select trash_id, bid, tid, 0 as pid, 0 as fid, title, '' as text, author, deleter, deletetime, 'thread' as trash_type from trash_threads $where";
    }

    if (empty($parts)) {
        return array(array('code' => '0', 'msg' => '回收站为空', 'items' => '0'));
    }

    $union = implode(' union all ', $parts);
    $stmt = "select * from ($union) as t order by deletetime desc limit $offset, $limit";
    $res = mysqli_query($con, $stmt);

    $out = array();
    while ($row = mysqli_fetch_array($res)) {
        $item = array();
        foreach ($row as $key => $value) {
            if (is_long($key)) continue;
            $item[$key] = is_null($value) ? '' : strval($value);
        }
        $out[] = $item;
    }

    if (empty($out)) {
        return array(array('code' => '0', 'msg' => '回收站为空', 'items' => '0'));
    }

    return $out;
}

// Restore a deleted post or thread from trash.
function jiekoufunc_trash_restore($con, $token, $type, $bid, $tid, $pid, $trash_id) {
    $time = time();
    $a = jiekoufunc_getrights($con, $bid, $token);

    if ($a[0] <= 0) {
        return jiekoufunc_report('5', '权限不足！仅版主或管理员可恢复帖子。');
    }
    $username = $a[1];
    $ip = $a[2];

    if ($type == 'thread') {
        // ========== Restore entire thread ==========
        $stmt = "select * from trash_threads where trash_id=$trash_id and bid=$bid and tid=$tid";
        $res = mysqli_query($con, $stmt);
        if (mysqli_num_rows($res) == 0) {
            return jiekoufunc_report('3', '回收站中未找到该主题。');
        }
        $thread = mysqli_fetch_array($res);

        // Check for tid conflict
        $stmt_chk = "select tid from threads where bid=$bid and tid=$tid";
        if (mysqli_num_rows(mysqli_query($con, $stmt_chk)) != 0) {
            return jiekoufunc_report('4', '目标版块已存在相同 tid 的主题。');
        }

        // Restore threads row
        $th_title = mysqli_real_escape_string($con, $thread['title']);
        $th_author = mysqli_real_escape_string($con, $thread['author']);
        $th_replyer = isset($thread['replyer']) ? "'" . mysqli_real_escape_string($con, $thread['replyer']) . "'" : "NULL";
        $th_click = intval($thread['click']);
        $th_reply = intval($thread['reply']);
        $th_guest = intval($thread['guesture']);
        $th_extr = intval($thread['extr']);
        $th_top = intval($thread['top']);
        $th_locked = intval($thread['locked']);
        $th_ts = intval($thread['timestamp']);
        $th_pd = isset($thread['postdate']) ? "'" . mysqli_real_escape_string($con, $thread['postdate']) . "'" : "NULL";

        $stmt_ins = "insert into threads
            (bid, tid, title, author, replyer, click, reply, guesture,
             extr, top, locked, timestamp, postdate)
            values ($bid, $tid, '$th_title', '$th_author', $th_replyer,
                    $th_click, $th_reply, $th_guest, $th_extr, $th_top,
                    $th_locked, $th_ts, $th_pd)";
        mysqli_query($con, $stmt_ins);

        // Restore all posts under this thread
        $stmt_posts = "select * from trash_posts where bid=$bid and tid=$tid order by pid";
        $res_posts = mysqli_query($con, $stmt_posts);
        $restored_count = 0;
        $restored_authors = array();  // 收集作者信息用于恢复计数器
        while ($row = mysqli_fetch_array($res_posts)) {
            $p_fid = intval($row['fid']);
            $p_pid = intval($row['pid']);
            $p_title = mysqli_real_escape_string($con, $row['title']);
            $p_author = mysqli_real_escape_string($con, $row['author']);
            $p_text = mysqli_real_escape_string($con, $row['text']);
            $p_ishtml = mysqli_real_escape_string($con, $row['ishtml']);
            $p_attachs = mysqli_real_escape_string($con, $row['attachs']);
            $p_rtime = intval($row['replytime']);
            $p_utime = intval($row['updatetime']);
            $p_sig = intval($row['sig']);
            $p_type = mysqli_real_escape_string($con, $row['type']);
            $p_ip = mysqli_real_escape_string($con, $row['ip']);
            $p_lzl = intval($row['lzl']);

            $stmt_ins_p = "insert ignore into posts
                (bid, tid, pid, fid, title, author, text, ishtml, attachs,
                 replytime, updatetime, sig, type, ip, lzl)
                values ($bid, $tid, $p_pid, $p_fid,
                        '$p_title', '$p_author', '$p_text', '$p_ishtml', '$p_attachs',
                        $p_rtime, $p_utime, $p_sig, '$p_type', '$p_ip', $p_lzl)";
            mysqli_query($con, $stmt_ins_p);
            if (mysqli_affected_rows($con) > 0) {
                $restored_count++;
                // 记录每位作者的首帖/回帖数量（同一作者可能同时有首帖和回帖）
                if (!isset($restored_authors[$p_author])) {
                    $restored_authors[$p_author] = array('first' => 0, 'reply' => 0);
                }
                if (intval($p_pid) == 1) {
                    $restored_authors[$p_author]['first']++;
                } else {
                    $restored_authors[$p_author]['reply']++;
                }
            }
        }

        // 恢复所有涉及用户的发帖/回帖/灌水计数器
        foreach ($restored_authors as $author_name => $counts) {
            for ($i = 0; $i < $counts['first']; $i++) {
                jiekoufunc_adjust_post_count($con, $author_name, $bid, true, +1);
            }
            for ($i = 0; $i < $counts['reply']; $i++) {
                jiekoufunc_adjust_post_count($con, $author_name, $bid, false, +1);
            }
        }

        $statement = "delete from trash_posts where bid=$bid and tid=$tid";
        mysqli_query($con, $statement);
        $statement = "delete from trash_threads where trash_id=$trash_id";
        mysqli_query($con, $statement);

        return array(array(
            'code' => '0', 'msg' => 'ok', 'restored' => strval($restored_count)
        ));
    }

    if ($type == 'post') {
        // ========== Restore single post ==========
        $stmt = "select * from trash_posts where trash_id=$trash_id and bid=$bid and tid=$tid and pid=$pid";
        $res = mysqli_query($con, $stmt);
        if (mysqli_num_rows($res) == 0) {
            return jiekoufunc_report('3', '回收站中未找到该帖子。');
        }
        $row = mysqli_fetch_array($res);

        // Check parent thread exists
        $stmt_th = "select reply from threads where bid=$bid and tid=$tid";
        $res_th = mysqli_query($con, $stmt_th);
        if (mysqli_num_rows($res_th) == 0) {
            return jiekoufunc_report('4', '父主题不存在，无法恢复回帖。请先恢复主题。');
        }
        $th = mysqli_fetch_row($res_th);
        $current_reply = intval($th[0]);

        // Determine restore pid by replytime to preserve original post order.
        // Using stored pid directly is unsafe: if pid=3 was deleted twice, both
        // trash entries carry pid=3 but belong at different positions.
        $my_rtime = intval($row['replytime']);
        $stmt_max = "select max(pid) from posts where bid=$bid and tid=$tid";
        $res_max = mysqli_query($con, $stmt_max);
        $max_pid = intval(mysqli_fetch_row($res_max)[0]);
        $restore_pid = 1;
        if ($max_pid > 0) {
            $stmt_pos = "select pid, replytime from posts where bid=$bid and tid=$tid order by pid asc";
            $res_pos = mysqli_query($con, $stmt_pos);
            while ($post_pos = mysqli_fetch_array($res_pos)) {
                if ($my_rtime < intval($post_pos['replytime'])) break;
                $restore_pid = intval($post_pos['pid']) + 1;
            }
        }
        if ($restore_pid > $max_pid + 1) $restore_pid = $max_pid + 1;
        if ($restore_pid <= 0) $restore_pid = 1;

        // Shift subsequent posts
        if ($restore_pid <= $max_pid) {
            $statement = "update posts set pid=pid+1 where bid=$bid && tid=$tid && pid>=$restore_pid";
            mysqli_query($con, $statement);
        }

        $p_fid = intval($row['fid']);
        $p_title = mysqli_real_escape_string($con, $row['title']);
        $p_author = mysqli_real_escape_string($con, $row['author']);
        $p_text = mysqli_real_escape_string($con, $row['text']);
        $p_ishtml = mysqli_real_escape_string($con, $row['ishtml']);
        $p_attachs = mysqli_real_escape_string($con, $row['attachs']);
        $p_rtime = intval($row['replytime']);
        $p_utime = intval($row['updatetime']);
        $p_sig = intval($row['sig']);
        $p_type = mysqli_real_escape_string($con, $row['type']);
        $p_ip = mysqli_real_escape_string($con, $row['ip']);
        $p_lzl = intval($row['lzl']);

        $stmt_ins = "insert ignore into posts
            (bid, tid, pid, fid, title, author, text, ishtml, attachs,
             replytime, updatetime, sig, type, ip, lzl)
            values ($bid, $tid, $restore_pid, $p_fid,
                    '$p_title', '$p_author', '$p_text', '$p_ishtml', '$p_attachs',
                    $p_rtime, $p_utime, $p_sig, '$p_type', '$p_ip', $p_lzl)";
        mysqli_query($con, $stmt_ins);

        // 恢复被删帖作者的计数器（首帖恢复 post/water，回帖恢复 reply/water）
        jiekoufunc_adjust_post_count($con, $p_author, $bid, ($restore_pid == 1), +1);

        // Update thread metadata
        $new_reply = $current_reply + 1;
        if ($restore_pid == 1) {
            $statement = "update threads set title='$p_title', author='$p_author', reply=$new_reply where bid=$bid && tid=$tid";
            mysqli_query($con, $statement);
        } else {
            $statement = "update threads set reply=$new_reply where bid=$bid && tid=$tid";
            mysqli_query($con, $statement);
        }

        $statement = "delete from trash_posts where trash_id=$trash_id";
        mysqli_query($con, $statement);

        return array(array(
            'code' => '0', 'msg' => 'ok', 'restored' => '1', 'new_pid' => strval($restore_pid)
        ));
    }

    return jiekoufunc_report('14', 'type 参数无效，请使用 post 或 thread。');
}

// Permanently delete a trash item (admin only).
function jiekoufunc_trash_delete($con, $token, $type, $bid, $tid, $pid, $trash_id) {
    $a = jiekoufunc_getrights($con, $bid, $token);
    if ($a[0] < 2) {
        return jiekoufunc_report('5', '权限不足！仅管理员可永久删除。');
    }

    if ($type == 'thread') {
        $statement = "delete from trash_posts where bid=$bid and tid=$tid";
        mysqli_query($con, $statement);
        $statement = "delete from trash_threads where trash_id=$trash_id";
        mysqli_query($con, $statement);
        return jiekoufunc_report('0', '');
    }

    if ($type == 'post') {
        $statement = "delete from trash_posts where trash_id=" . intval($trash_id);
        mysqli_query($con, $statement);
        return jiekoufunc_report('0', '');
    }

    return jiekoufunc_report('14', 'type 参数无效。');
}

// Batch clean old trash items (admin only).
function jiekoufunc_trash_clean($con, $token, $days) {
    $a = jiekoufunc_getrights($con, 0, $token);
    if ($a[0] < 2) {
        return jiekoufunc_report('5', '权限不足！仅管理员可执行批量清理。');
    }

    $days = max(1, intval($days ?: 90));
    $cutoff = time() - $days * 86400;

    $statement = "delete from trash_posts where deletetime < $cutoff";
    mysqli_query($con, $statement);
    $cnt_posts = mysqli_affected_rows($con);
    $statement = "delete from trash_threads where deletetime < $cutoff";
    mysqli_query($con, $statement);
    $cnt_threads = mysqli_affected_rows($con);

    return array(array(
        'code' => '0',
        'msg' => 'ok',
        'deleted_posts' => strval($cnt_posts + $cnt_threads)
    ));
}

// ============================================================================
//  Edit history
// ============================================================================

function jiekoufunc_edit_history($con, $token, $fid, $version_id) {
    $a = jiekoufunc_getrights($con, 0, $token);
    if ($a[0] == -1) {
        return jiekoufunc_report('1', '超时，请重新登录。');
    }
    $username = $a[1];

    // 检查是否有自己的编辑记录
    $stmt = "select max(version_id) from post_edit_history
             where fid=$fid and edit_by='$username'";
    $res = mysqli_query($con, $stmt);
    $row = mysqli_fetch_row($res);
    $max_own_id = ($row[0] !== null) ? intval($row[0]) : 0;

    // 判断是否当前作者
    $stmt = "select author from posts where fid=$fid";
    $res = mysqli_query($con, $stmt);
    $is_current_author = (mysqli_num_rows($res) > 0 && mysqli_fetch_row($res)[0] == $username);

    // 既没有编辑记录也不是当前作者 → 拒绝
    if ($max_own_id == 0 && !$is_current_author) {
        return jiekoufunc_report('5', '权限不足！');
    }
    // 当前作者但没有任何编辑记录 → 返回空
    if ($max_own_id == 0 && $is_current_author) {
        return array(array('code' => '0', 'msg' => '无编辑历史', 'count' => '0'));
    }

    // 构建可见范围：自己的记录 + 非当前作者时补一条"接管版本"
    if ($is_current_author) {
        $visible = "edit_by='$username'";
    } else {
        // 找到自己最后一次编辑之后、别人第一次编辑的那条记录（接管版本）
        $stmt = "select min(version_id) from post_edit_history
                 where fid=$fid and edit_by!='$username' and version_id > $max_own_id";
        $res = mysqli_query($con, $stmt);
        $row = mysqli_fetch_row($res);
        $next_id = ($row[0] !== null) ? intval($row[0]) : 0;
        if ($next_id > 0) {
            $visible = "(edit_by='$username' or version_id=$next_id)";
        } else {
            $visible = "edit_by='$username'";
        }
    }

    // 单版本查询
    if ($version_id > 0) {
        $stmt = "select * from post_edit_history
                 where version_id=$version_id and fid=$fid and $visible";
        $res = mysqli_query($con, $stmt);
        if (mysqli_num_rows($res) == 0) {
            return jiekoufunc_report('3', '版本不存在。');
        }
        $row = mysqli_fetch_array($res);

        return array(array(
            'code' => '0',
            'version_id' => strval($version_id),
            'text' => $row['text'],
            'edit_time' => strval($row['edit_time']),
            'edit_by' => $row['edit_by'],
            'parent_id' => strval($row['parent_id'] ?: '0'),
            'source' => $row['source'],
            'author' => $row['author'] ?: '',
            'fid' => strval($row['fid']),
            'bid' => strval($row['bid']),
            'tid' => strval($row['tid']),
            'pid' => strval($row['pid'])
        ));
    }

    // 版本列表
    $stmt = "select version_id, fid, bid, tid, pid, parent_id, source,
                    edit_time, edit_by, edit_ip
             from post_edit_history
             where fid=$fid and $visible
             order by version_id asc";
    $res = mysqli_query($con, $stmt);

    if (mysqli_num_rows($res) == 0) {
        return array(array('code' => '0', 'msg' => '无编辑历史', 'count' => '0'));
    }

    $out = array();
    $out[] = array('code' => '0', 'count' => strval(mysqli_num_rows($res)));
    while ($row = mysqli_fetch_array($res)) {
        $item = array();
        foreach ($row as $key => $value) {
            if (is_long($key)) continue;
            $item[$key] = is_null($value) ? '' : strval($value);
        }
        $out[] = $item;
    }

    return $out;
}

function jiekoufunc_restore_version($con, $token, $fid, $version_id) {
    $time = time();
    $a = jiekoufunc_getrights($con, 0, $token);
    if ($a[0] == -1) {
        return jiekoufunc_report('1', '超时，请重新登录。');
    }
    $username = $a[1];
    $ip = $a[2];

    // 获取目标历史版本（必须 fid 匹配，防止跨帖子恢复）
    $stmt = "select * from post_edit_history where version_id=$version_id and fid=$fid";
    $res = mysqli_query($con, $stmt);
    if (mysqli_num_rows($res) == 0) {
        return jiekoufunc_report('3', '版本不存在。');
    }
    $hist = mysqli_fetch_array($res);
    $target_text = $hist['text'];
    $target_author = $hist['author'];
    $his_bid = $hist['bid'];
    $his_tid = $hist['tid'];
    $his_pid = $hist['pid'];

    // 检查帖子是否仍存在（用 fid 定位，比 bid/tid/pid 更可靠）
    $stmt_post = "select * from posts where fid=$fid";
    $res_post = mysqli_query($con, $stmt_post);
    if (mysqli_num_rows($res_post) == 0) {
        return jiekoufunc_report('4', '目标帖子当前不存在（可能已被删除）。请先从回收站恢复。');
    }
    $cur = mysqli_fetch_array($res_post);
    $cur_author = $cur['author'];
    $cur_text = mysqli_real_escape_string($con, $cur['text']);
    $cur_author_esc = mysqli_real_escape_string($con, $cur_author);
    $cur_bid = intval($cur['bid']);
    $cur_tid = intval($cur['tid']);
    $cur_pid = intval($cur['pid']);

    // 权限判断：仅当前作者可恢复
    if ($username != $cur_author) {
        return jiekoufunc_report('5', '权限不足！仅帖子作者可恢复。');
    }

    // 确定恢复后的作者：优先使用历史记录中的 author（编辑前的作者）
    $restored_author = ($target_author && $target_author != '') ? $target_author : $cur_author;
    $restored_author_esc = mysqli_real_escape_string($con, $restored_author);

    // 查找当前头版本
    $stmt_head = "select version_id from post_edit_history
                  where fid=$fid order by version_id desc limit 1";
    $res_head = mysqli_query($con, $stmt_head);
    $head_id = (mysqli_num_rows($res_head) > 0)
        ? intval(mysqli_fetch_row($res_head)[0]) : 'NULL';

    // 步骤 1：快照当前内容（source=snapshot，防止丢失）
    $stmt_snap = "insert into post_edit_history
        (fid, bid, tid, pid, parent_id, text, author, source, edit_time, edit_by, edit_ip)
        values ($fid, $cur_bid, $cur_tid, $cur_pid, $head_id,
                '$cur_text', '$cur_author_esc', 'snapshot', $time, '$username', '$ip')";
    mysqli_query($con, $stmt_snap);

    // 步骤 2：插入恢复标记（source=restore，parent_id 指向被恢复的版本，形成分支）
    $esc_target = mysqli_real_escape_string($con, $target_text);
    $stmt_rest = "insert into post_edit_history
        (fid, bid, tid, pid, parent_id, text, author, source, edit_time, edit_by, edit_ip)
        values ($fid, $cur_bid, $cur_tid, $cur_pid, $version_id,
                '$esc_target', '$restored_author_esc', 'restore', $time, '$username', '$ip')";
    mysqli_query($con, $stmt_rest);

    // 步骤 3：用目标版本覆盖 posts（同时恢复作者）
    $stmt_upd = "update posts set text='$esc_target', author='$restored_author_esc', updatetime=$time
                 where fid=$fid";
    mysqli_query($con, $stmt_upd);

    // 如果作者发生变化，转移计数器
    if ($cur_author !== $restored_author) {
        jiekoufunc_adjust_post_count($con, $cur_author, $cur_bid, ($cur_pid == 1), -1);
        jiekoufunc_adjust_post_count($con, $restored_author, $cur_bid, ($cur_pid == 1), +1);
    }

    // 如果恢复的是首帖，同步更新 threads.author
    if ($cur_pid == 1) {
        $stmt_th = "update threads set author='$restored_author_esc'
                    where bid=$cur_bid and tid=$cur_tid";
        mysqli_query($con, $stmt_th);
    }

    return array(array(
        'code' => '0',
        'msg' => 'ok',
        'restored_from_version' => strval($version_id),
        'restored_author' => $restored_author
    ));
}

// ============================================================================
//  Business functions — Thread listing
// ============================================================================

/**
 * Return the N most recently posted threads.
 *
 * @param $con    mysqli connection
 * @param $params array with optional keys: limit (default 10, max 100), bid (0=all)
 */
function jiekoufunc_recent_threads($con, $params) {
    $limit = isset($params['limit']) ? intval($params['limit']) : 10;
    if ($limit <= 0) $limit = 10;
    if ($limit > 100) $limit = 100;
    $bid = isset($params['bid']) ? intval($params['bid']) : 0;

    $bid_where = ($bid > 0) ? "AND t.bid = $bid" : "";

    $sql = "SELECT t.bid, t.tid, t.title, t.author, t.replyer,
                   t.click, t.reply, t.timestamp, t.postdate, t.extr, t.top, t.locked
            FROM threads t
            WHERE 1 = 1 $bid_where
            ORDER BY t.timestamp DESC
            LIMIT $limit";

    return jiekoufunc_view_bbs_array($con, $sql);
}

// ============================================================================
//  Email verification — Helper functions
// ============================================================================

function jiekoufunc_is_pku_email($email) {
    // 学号 = 10 位数字，域名 = *.pku.edu.cn 或 bjmu.edu.cn
    if (preg_match('/^\d{10}@(.+\.)*pku\.edu\.cn$/i', $email)) return true;
    if (preg_match('/^\d{10}@bjmu\.edu\.cn$/i', $email)) return true;
    return false;
}

function jiekoufunc_is_muted($con, $username, $bid = 0) {
    if (!CAPUBBS_ENABLE_POST_CONTROL) return false;

    $username_esc = mysqli_real_escape_string($con, $username);
    $result = mysqli_fetch_array(mysqli_query($con,
        "SELECT verified, post, reply, mail FROM userinfo WHERE username='$username_esc'"));
    if (!$result) return false;

    // bid=28 板块允许未验证邮箱且发帖/回帖数不足的用户发言
    if (intval($result['verified']) === 0) {
        if ((intval($result['post']) + intval($result['reply'])) <= 20) {
            if (intval($bid) !== 28) {
                return '邮箱未验证';
            }
        }
    }

    if (CAPUBBS_ENABLE_EMAIL_MUTE) {
        $mail = $result['mail'];
        if ($mail) {
            $mail_esc = mysqli_real_escape_string($con, $mail);
            $mute_check = mysqli_fetch_array(mysqli_query($con,
                "SELECT COUNT(*) as cnt FROM email_mutes WHERE email='$mail_esc' AND active=1"));
            if ($mute_check && intval($mute_check['cnt']) > 0) {
                return '邮箱已被管理员禁言';
            }
        }
    }

    return false;
}

function jiekoufunc_can_send_code($con, $username, $email, $type) {
    $username_esc = mysqli_real_escape_string($con, $username);
    $email_esc = mysqli_real_escape_string($con, $email);
    $one_min_ago = time() - 60;
    $result = mysqli_fetch_array(mysqli_query($con,
        "SELECT COUNT(*) as cnt FROM email_verification
         WHERE username='$username_esc' AND email='$email_esc' AND type='$type'
         AND created_at > $one_min_ago"));
    return ($result && intval($result['cnt']) === 0);
}

function jiekoufunc_invalidate_codes($con, $username, $email, $type) {
    $username_esc = mysqli_real_escape_string($con, $username);
    $email_esc = mysqli_real_escape_string($con, $email);
    mysqli_query($con,
        "UPDATE email_verification SET used=1
         WHERE username='$username_esc' AND email='$email_esc' AND type='$type' AND used=0");
}

// ============================================================================
//  Email verification — API handlers
// ============================================================================

function jiekoufunc_sendRegisterCode($con, $params) {
    if (!CAPUBBS_ENABLE_EMAIL_VERIFY) {
        return array(array('code' => strval(ApiError::FEATURE_DISABLED),
            'msg' => '邮箱验证功能已被管理员关闭。'));
    }

    $email = isset($params['email']) ? trim($params['email']) : '';
    if (empty($email)) {
        return array(array('code' => strval(ApiError::MISSING_FIELD),
            'msg' => '请输入邮箱地址。'));
    }

    if (!jiekoufunc_is_pku_email($email)) {
        return array(array('code' => strval(ApiError::INVALID_EMAIL_DOMAIN),
            'msg' => '仅支持 学号@*.pku.edu.cn 或 学号@bjmu.edu.cn（学号为10位数字）。'));
    }

    $email_esc = mysqli_real_escape_string($con, $email);

    $one_min_ago = time() - 60;
    $rate_check = mysqli_fetch_array(mysqli_query($con,
        "SELECT COUNT(*) as cnt FROM email_verification
         WHERE email='$email_esc' AND type='register' AND created_at > $one_min_ago"));
    if ($rate_check && intval($rate_check['cnt']) > 0) {
        return array(array('code' => strval(ApiError::VERIFY_RATE_LIMITED),
            'msg' => '发送过于频繁，请1分钟后再试。'));
    }

    // 标记旧的同邮箱注册验证码为已使用
    mysqli_query($con,
        "UPDATE email_verification SET used=1
         WHERE email='$email_esc' AND type='register' AND used=0");

    $code = Mailer::generateCode();
    $now = time();
    $expires = $now + CAPUBBS_VERIFY_CODE_EXPIRE * 60;

    mysqli_query($con,
        "INSERT INTO email_verification (username, email, code, type, created_at, expires_at)
         VALUES ('', '$email_esc', '$code', 'register', $now, $expires)");

    $result = Mailer::sendVerifyCode($email, $code);
    if (!$result['success']) {
        return jiekoufunc_report('8', '邮件发送失败: ' . $result['message']);
    }

    return array(array('code' => '0', 'msg' => '验证码已发送，请检查邮箱。'));
}

function jiekoufunc_sendVerifyCode($con, $token, $params) {
    if (!CAPUBBS_ENABLE_EMAIL_VERIFY) {
        return array(array('code' => strval(ApiError::FEATURE_DISABLED),
            'msg' => '邮箱验证功能已被管理员关闭。'));
    }

    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return jiekoufunc_report('1', '会话超时，请重新登录。');
    }
    $username = $user['username'];

    $type = isset($params['type']) ? $params['type'] : 'verify_existing';
    if (!in_array($type, array('register', 'change_email', 'verify_existing'))) {
        return jiekoufunc_report('14', '无效的验证类型。');
    }

    if ($type === 'change_email') {
        $target_email = isset($params['new_email']) ? $params['new_email'] : '';
        if (empty($target_email)) {
            return jiekoufunc_report('3', '缺少新邮箱地址。');
        }
        if ($target_email === $user['mail']) {
            return jiekoufunc_report('3', '新邮箱与当前邮箱相同，无需更换。');
        }
    } else {
        $username_esc = mysqli_real_escape_string($con, $username);
        $res = mysqli_fetch_array(mysqli_query($con,
            "SELECT mail FROM userinfo WHERE username='$username_esc'"));
        $target_email = $res ? $res['mail'] : '';
        if (empty($target_email)) {
            return jiekoufunc_report('3', '您尚未设置邮箱，请先在编辑资料页面设置邮箱。');
        }
    }

    if (!jiekoufunc_is_pku_email($target_email)) {
        return array(array('code' => strval(ApiError::INVALID_EMAIL_DOMAIN),
            'msg' => '仅支持 学号@*.pku.edu.cn 或 学号@bjmu.edu.cn。'));
    }

    if (!jiekoufunc_can_send_code($con, $username, $target_email, $type)) {
        return array(array('code' => strval(ApiError::VERIFY_RATE_LIMITED),
            'msg' => '发送过于频繁，请1分钟后再试。'));
    }

    jiekoufunc_invalidate_codes($con, $username, $target_email, $type);

    $code = Mailer::generateCode();
    $now = time();
    $expires = $now + CAPUBBS_VERIFY_CODE_EXPIRE * 60;
    $username_esc = mysqli_real_escape_string($con, $username);
    $email_esc = mysqli_real_escape_string($con, $target_email);

    mysqli_query($con,
        "INSERT INTO email_verification (username, email, code, type, created_at, expires_at)
         VALUES ('$username_esc', '$email_esc', '$code', '$type', $now, $expires)");

    $result = Mailer::sendVerifyCode($target_email, $code);
    if (!$result['success']) {
        return jiekoufunc_report('8', '邮件发送失败: ' . $result['message']);
    }

    return array(array('code' => '0', 'msg' => '验证码已发送，请检查邮箱。'));
}

function jiekoufunc_verifyEmail($con, $token, $params) {
    if (!CAPUBBS_ENABLE_EMAIL_VERIFY) {
        return array(array('code' => strval(ApiError::FEATURE_DISABLED),
            'msg' => '邮箱验证功能已被管理员关闭。'));
    }

    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return jiekoufunc_report('1', '会话超时，请重新登录。');
    }
    $username = $user['username'];

    $code = isset($params['code']) ? $params['code'] : '';
    $type = isset($params['type']) ? $params['type'] : 'verify_existing';
    if (empty($code)) {
        return jiekoufunc_report('3', '缺少验证码。');
    }

    $username_esc = mysqli_real_escape_string($con, $username);
    $code_esc = mysqli_real_escape_string($con, $code);
    $result = mysqli_fetch_array(mysqli_query($con,
        "SELECT * FROM email_verification
         WHERE username='$username_esc' AND code='$code_esc' AND type='$type'
         AND used=0 ORDER BY id DESC LIMIT 1"));

    if (!$result) {
        return array(array('code' => strval(ApiError::VERIFY_CODE_INVALID),
            'msg' => '验证码无效。'));
    }

    if (intval($result['expires_at']) < time()) {
        return array(array('code' => strval(ApiError::VERIFY_CODE_EXPIRED),
            'msg' => '验证码已过期，请重新发送。'));
    }

    $verification_id = intval($result['id']);
    $verified_email = $result['email'];
    mysqli_query($con, "UPDATE email_verification SET used=1 WHERE id=$verification_id");

    if ($type === 'change_email') {
        $email_esc = mysqli_real_escape_string($con, $verified_email);
        mysqli_query($con,
            "UPDATE userinfo SET mail='$email_esc', verified=1 WHERE username='$username_esc'");
    } else {
        mysqli_query($con,
            "UPDATE userinfo SET verified=1 WHERE username='$username_esc'");
    }

    return array(array('code' => '0', 'msg' => '邮箱验证成功。'));
}

function jiekoufunc_sendResetPasswordCode($con, $params) {
    if (!CAPUBBS_ENABLE_EMAIL_VERIFY) {
        return array(array('code' => strval(ApiError::FEATURE_DISABLED),
            'msg' => '邮箱验证功能已被管理员关闭。'));
    }

    $username = isset($params['username']) && !is_array($params['username']) ? strval($params['username']) : '';
    if (trim($username) === '') {
        $username = '';
    }
    $email = isset($params['email']) ? trim($params['email']) : '';
    if (empty($email)) {
        return jiekoufunc_report('3', '请输入邮箱地址。');
    }

    if (!jiekoufunc_is_pku_email($email)) {
        return array(array('code' => strval(ApiError::INVALID_EMAIL_DOMAIN),
            'msg' => '仅支持 学号@*.pku.edu.cn 或 学号@bjmu.edu.cn。'));
    }

    $email_esc = mysqli_real_escape_string($con, $email);
    if ($username !== '') {
        $username_esc = mysqli_real_escape_string($con, $username);
        $user_query = mysqli_query($con,
            "SELECT username FROM userinfo
             WHERE username='$username_esc' AND mail='$email_esc' AND verified=1 LIMIT 1");
    } else {
        // 兼容旧调用方；同一邮箱对应多个账号时不得随机选择其中一个。
        $user_query = mysqli_query($con,
            "SELECT username FROM userinfo WHERE mail='$email_esc' AND verified=1 LIMIT 2");
    }

    $res = false;
    if ($user_query && mysqli_num_rows($user_query) === 1) {
        $res = mysqli_fetch_array($user_query);
    }

    // 不管 ID 与邮箱是否匹配，统一返回成功，避免账号和邮箱枚举。
    if (!$res) {
        return array(array('code' => '0', 'msg' => '验证码已发送，请检查邮箱。'));
    }
    $username = $res['username'];

    $type = 'reset_password';
    if (!jiekoufunc_can_send_code($con, $username, $email, $type)) {
        return array(array('code' => strval(ApiError::VERIFY_RATE_LIMITED),
            'msg' => '发送过于频繁，请1分钟后再试。'));
    }

    jiekoufunc_invalidate_codes($con, $username, $email, $type);

    $code = Mailer::generateCode();
    $now = time();
    $expires = $now + CAPUBBS_VERIFY_CODE_EXPIRE * 60;
    $username_esc = mysqli_real_escape_string($con, $username);

    mysqli_query($con,
        "INSERT INTO email_verification (username, email, code, type, created_at, expires_at)
         VALUES ('$username_esc', '$email_esc', '$code', '$type', $now, $expires)");

    $result = Mailer::sendVerifyCode($email, $code);
    if (!$result['success']) {
        return jiekoufunc_report('8', '邮件发送失败: ' . $result['message']);
    }

    return array(array('code' => '0', 'msg' => '验证码已发送，请检查邮箱。'));
}

function jiekoufunc_resetPasswordByEmail($con, $params) {
    if (!CAPUBBS_ENABLE_EMAIL_VERIFY) {
        return array(array('code' => strval(ApiError::FEATURE_DISABLED),
            'msg' => '邮箱验证功能已被管理员关闭。'));
    }

    $username = isset($params['username']) && !is_array($params['username']) ? strval($params['username']) : '';
    if (trim($username) === '') {
        $username = '';
    }
    $email = isset($params['email']) ? trim($params['email']) : '';
    $code = isset($params['code']) ? trim($params['code']) : '';
    if (empty($email) || empty($code)) {
        return jiekoufunc_report('3', '缺少参数。');
    }

    if (!jiekoufunc_is_pku_email($email)) {
        return array(array('code' => strval(ApiError::INVALID_EMAIL_DOMAIN),
            'msg' => '仅支持 学号@*.pku.edu.cn 或 学号@bjmu.edu.cn。'));
    }

    $email_esc = mysqli_real_escape_string($con, $email);
    $code_esc = mysqli_real_escape_string($con, $code);
    $username_condition = '';
    if ($username !== '') {
        $username_esc = mysqli_real_escape_string($con, $username);
        $username_condition = "username='$username_esc' AND ";
    }
    $result = mysqli_fetch_array(mysqli_query($con,
        "SELECT * FROM email_verification
         WHERE {$username_condition}email='$email_esc' AND code='$code_esc' AND type='reset_password'
         AND used=0 ORDER BY id DESC LIMIT 1"));

    if (!$result) {
        return array(array('code' => strval(ApiError::VERIFY_CODE_INVALID),
            'msg' => '验证码无效。'));
    }

    if (intval($result['expires_at']) < time()) {
        return array(array('code' => strval(ApiError::VERIFY_CODE_EXPIRED),
            'msg' => '验证码已过期，请重新发送。'));
    }

    $verification_id = intval($result['id']);
    $username = $result['username'];
    mysqli_query($con, "UPDATE email_verification SET used=1 WHERE id=$verification_id");

    $username_esc = mysqli_real_escape_string($con, $username);
    $chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    $newPassword = '';
    for ($i = 0; $i < 8; $i++) {
        $newPassword .= $chars[mt_rand(0, strlen($chars) - 1)];
    }
    $newPasswordHash = md5($newPassword);
    mysqli_query($con,
        "UPDATE userinfo SET password='$newPasswordHash', tokentime=0 WHERE username='$username_esc'");

    Mailer::sendPasswordResetNotice($email, $username, $newPassword);

    return array(array('code' => '0', 'msg' => '密码已重置，新密码已发送至您的邮箱，请登录后尽快修改。'));
}

function jiekoufunc_muteEmail($con, $token, $params) {
    if (!CAPUBBS_ENABLE_EMAIL_MUTE) {
        return array(array('code' => strval(ApiError::FEATURE_DISABLED),
            'msg' => '邮箱禁言功能已被管理员关闭。'));
    }

    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return jiekoufunc_report('1', '会话超时，请重新登录。');
    }
    $operator = $user['username'];

    $email = isset($params['email']) ? $params['email'] : '';
    if (empty($email)) {
        return jiekoufunc_report('3', '缺少邮箱地址。');
    }

    if (!jiekoufunc_is_pku_email($email)) {
        return array(array('code' => strval(ApiError::INVALID_EMAIL_DOMAIN),
            'msg' => '仅支持 学号@*.pku.edu.cn 或 学号@bjmu.edu.cn。'));
    }

    $email_esc = mysqli_real_escape_string($con, $email);
    $check = mysqli_fetch_array(mysqli_query($con,
        "SELECT id, active FROM email_mutes WHERE email='$email_esc' LIMIT 1"));
    if ($check) {
        if (intval($check['active']) === 1) {
            return array(array('code' => strval(ApiError::EMAIL_ALREADY_MUTED),
                'msg' => '该邮箱已被禁言。'));
        }
        // 之前禁言过但已解除，重新激活
        $mute_id = intval($check['id']);
        $reason = isset($params['reason']) ? mysqli_real_escape_string($con, $params['reason']) : '';
        $operator_esc = mysqli_real_escape_string($con, $operator);
        $now = time();
        mysqli_query($con,
            "UPDATE email_mutes SET muted_by='$operator_esc', reason='$reason', created_at=$now, active=1 WHERE id=$mute_id");
        return array(array('code' => '0', 'msg' => '已禁言邮箱 ' . $email));
    }

    $reason = isset($params['reason']) ? mysqli_real_escape_string($con, $params['reason']) : '';
    $operator_esc = mysqli_real_escape_string($con, $operator);
    $now = time();
    mysqli_query($con,
        "INSERT INTO email_mutes (email, muted_by, reason, created_at)
         VALUES ('$email_esc', '$operator_esc', '$reason', $now)");

    return array(array('code' => '0', 'msg' => '已禁言邮箱 ' . $email));
}

function jiekoufunc_unmuteEmail($con, $token, $params) {
    if (!CAPUBBS_ENABLE_EMAIL_MUTE) {
        return array(array('code' => strval(ApiError::FEATURE_DISABLED),
            'msg' => '邮箱禁言功能已被管理员关闭。'));
    }

    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return jiekoufunc_report('1', '会话超时，请重新登录。');
    }

    $email = isset($params['email']) ? $params['email'] : '';
    if (empty($email)) {
        return jiekoufunc_report('3', '缺少邮箱地址。');
    }

    $email_esc = mysqli_real_escape_string($con, $email);
    mysqli_query($con, "UPDATE email_mutes SET active=0 WHERE email='$email_esc' AND active=1");
    if (mysqli_affected_rows($con) === 0) {
        return array(array('code' => strval(ApiError::EMAIL_NOT_MUTED),
            'msg' => '该邮箱未被禁言。'));
    }

    return array(array('code' => '0', 'msg' => '已取消禁言邮箱 ' . $email));
}

function jiekoufunc_listEmailMutes($con, $token) {
    if (!CAPUBBS_ENABLE_EMAIL_MUTE) {
        return array(array('code' => strval(ApiError::FEATURE_DISABLED),
            'msg' => '邮箱禁言功能已被管理员关闭。'));
    }

    $user = jiekoufunc_token2user($con, $token);
    if (!$user) {
        return jiekoufunc_report('1', '会话超时，请重新登录。');
    }

    $result = mysqli_query($con,
        "SELECT email_mutes.*,
            (SELECT GROUP_CONCAT(userinfo.username ORDER BY userinfo.username SEPARATOR '\n')
             FROM userinfo WHERE userinfo.mail=email_mutes.email) AS usernames
         FROM email_mutes
         WHERE active=1
         ORDER BY created_at DESC");
    $infos = array();
    while ($res = mysqli_fetch_array($result)) {
        $info = array();
        foreach ($res as $key => $value) {
            if (is_long($key)) continue;
            $info[$key] = $value;
        }
        $infos[] = $info;
    }
    return $infos;
}

function jiekoufunc_management_member_lookup($con, $params) {
    $username = isset($params['username']) && !is_array($params['username']) ? strval($params['username']) : '';
    if (trim($username) === '') {
        return jiekoufunc_report('14', '缺少会员 ID。');
    }

    $username_esc = mysqli_real_escape_string($con, $username);
    $result = mysqli_query($con,
        "SELECT username, icon, regdate, rights, mail
         FROM userinfo
         WHERE username='$username_esc'
         LIMIT 1");
    $member = mysqli_fetch_assoc($result);
    if (!$member) {
        return jiekoufunc_report('3', '用户不存在。');
    }

    $member_mail = isset($member['mail']) ? trim(strval($member['mail'])) : '';
    $related_ids = array($member['username']);
    $muted = 0;
    if ($member_mail !== '') {
        $mail_esc = mysqli_real_escape_string($con, $member_mail);
        $related_ids = array();
        $related_result = mysqli_query($con,
            "SELECT username FROM userinfo WHERE mail='$mail_esc' ORDER BY username");
        while ($related = mysqli_fetch_assoc($related_result)) {
            $related_ids[] = $related['username'];
        }

        $mute_result = mysqli_fetch_assoc(mysqli_query($con,
            "SELECT COUNT(*) AS count FROM email_mutes WHERE email='$mail_esc' AND active=1"));
        $muted = $mute_result && intval($mute_result['count']) > 0 ? 1 : 0;
    }

    return array(
        array('code' => '0', 'count' => '1'),
        array(
            'username' => $member['username'],
            'icon' => $member['icon'],
            'regdate' => $member['regdate'],
            'rights' => $member['rights'],
            'mail' => $member_mail,
            'muted' => $muted,
            'related_ids' => $related_ids,
        ),
    );
}

function jiekoufunc_management_elevated_members($con) {
    $result = mysqli_query($con,
        "SELECT username, icon, regdate, rights, mail
         FROM userinfo
         WHERE rights>0
         ORDER BY rights DESC, username");
    if (!$result) {
        return jiekoufunc_report('8', '读取权限会员失败。');
    }

    $members = array(array('code' => '0', 'count' => strval(mysqli_num_rows($result))));
    while ($member = mysqli_fetch_assoc($result)) {
        $members[] = $member;
    }
    return $members;
}

function jiekoufunc_management_rights_transition_allowed($current_rights, $target_rights) {
    $transition = strval(intval($current_rights)) . '>' . strval(intval($target_rights));
    return in_array($transition, array('0>2', '2>0', '1>2'), true);
}

function jiekoufunc_management_member_rights($con, $params) {
    $username = isset($params['username']) && !is_array($params['username']) ? strval($params['username']) : '';
    if (trim($username) === '') {
        return jiekoufunc_report('14', '缺少会员 ID。');
    }
    if (!isset($params['rights']) || !preg_match('/^[0-2]$/', strval($params['rights']))) {
        return jiekoufunc_report('14', '目标权限必须为 0、1 或 2。');
    }

    $target_rights = intval($params['rights']);
    $username_esc = mysqli_real_escape_string($con, $username);
    $member = mysqli_fetch_assoc(mysqli_query($con,
        "SELECT rights FROM userinfo WHERE username='$username_esc' LIMIT 1"));
    if (!$member) {
        return jiekoufunc_report('3', '用户不存在。');
    }

    $current_rights = intval($member['rights']);
    if ($current_rights > 2) {
        return jiekoufunc_report('5', '高级权限会员受保护。');
    }
    if (!jiekoufunc_management_rights_transition_allowed($current_rights, $target_rights)) {
        return jiekoufunc_report('14', '不支持该会员权限调整。');
    }

    if ($current_rights === 2 && $target_rights === 0) {
        $moderator_board = mysqli_fetch_assoc(mysqli_query($con,
            "SELECT bid FROM boardinfo
             WHERE m1='$username_esc' OR m2='$username_esc' OR m3='$username_esc' OR m4='$username_esc'
             LIMIT 1"));
        if ($moderator_board) {
            $target_rights = 1;
        }
    }

    mysqli_query($con,
        "UPDATE userinfo
         SET rights=$target_rights
         WHERE username='$username_esc' AND rights=$current_rights");
    if (mysqli_affected_rows($con) !== 1) {
        return jiekoufunc_report('8', '会员权限已发生变化，请刷新后重试。');
    }

    return jiekoufunc_management_member_lookup($con, array('username' => $username));
}

function jiekoufunc_management_board_moderator($con, $params) {
    $bid = isset($params['bid']) ? intval($params['bid']) : 0;
    $username = isset($params['username']) && !is_array($params['username']) ? strval($params['username']) : '';
    $action = isset($params['action']) ? trim($params['action']) : '';
    if ($bid <= 0 || trim($username) === '' || !in_array($action, array('add', 'remove'), true)) {
        return jiekoufunc_report('14', '缺少有效的版块、会员 ID 或操作类型。');
    }

    $board = mysqli_fetch_assoc(mysqli_query($con,
        "SELECT bid, bbstitle, m1, m2, m3, m4 FROM boardinfo WHERE bid=$bid LIMIT 1"));
    if (!$board) {
        return jiekoufunc_report('3', '版块不存在。');
    }

    $current_slots = array();
    $moderators = array();
    for ($i = 1; $i <= 4; $i++) {
        $slot = isset($board['m' . $i]) ? trim(strval($board['m' . $i])) : '';
        $current_slots[] = $slot;
        if ($slot !== '' && !in_array($slot, $moderators, true)) {
            $moderators[] = $slot;
        }
    }

    $username_esc = mysqli_real_escape_string($con, $username);
    if ($action === 'add') {
        $member = mysqli_fetch_assoc(mysqli_query($con,
            "SELECT rights FROM userinfo WHERE username='$username_esc' LIMIT 1"));
        if (!$member) {
            return jiekoufunc_report('3', '用户不存在。');
        }
        if (in_array($username, $moderators, true)) {
            return jiekoufunc_report('14', '该会员已经是本版版主。');
        }
        if (count($moderators) >= 4) {
            return jiekoufunc_report('14', '本版已有 4 名版主，无法继续添加。');
        }

        if (intval($member['rights']) === 0) {
            mysqli_query($con,
                "UPDATE userinfo SET rights=1 WHERE username='$username_esc' AND rights=0");
            if (mysqli_affected_rows($con) !== 1) {
                $latest = mysqli_fetch_assoc(mysqli_query($con,
                    "SELECT rights FROM userinfo WHERE username='$username_esc' LIMIT 1"));
                if (!$latest || intval($latest['rights']) === 0) {
                    return jiekoufunc_report('8', '会员权限已发生变化，请刷新后重试。');
                }
            }
        }
        $moderators[] = $username;
    } else {
        if (!in_array($username, $moderators, true)) {
            return jiekoufunc_report('14', '该会员不是本版版主。');
        }
        $moderators = array_values(array_filter($moderators, function ($moderator) use ($username) {
            return $moderator !== $username;
        }));
    }

    $next_slots = array_pad(array_slice($moderators, 0, 4), 4, '');
    $set_parts = array();
    $guard_parts = array('bid=' . $bid);
    for ($i = 0; $i < 4; $i++) {
        $column = 'm' . strval($i + 1);
        $next_esc = mysqli_real_escape_string($con, $next_slots[$i]);
        $current_esc = mysqli_real_escape_string($con, $current_slots[$i]);
        $set_parts[] = "$column='$next_esc'";
        $guard_parts[] = "COALESCE($column, '')='$current_esc'";
    }
    mysqli_query($con,
        'UPDATE boardinfo SET ' . implode(', ', $set_parts) .
        ' WHERE ' . implode(' AND ', $guard_parts));
    if (mysqli_affected_rows($con) !== 1) {
        return jiekoufunc_report('8', '版主名单已发生变化，请刷新后重试。');
    }

    if ($action === 'remove') {
        $member = mysqli_fetch_assoc(mysqli_query($con,
            "SELECT rights FROM userinfo WHERE username='$username_esc' LIMIT 1"));
        if ($member && intval($member['rights']) === 1) {
            $remaining = mysqli_fetch_assoc(mysqli_query($con,
                "SELECT COUNT(*) AS count FROM boardinfo
                 WHERE m1='$username_esc' OR m2='$username_esc' OR m3='$username_esc' OR m4='$username_esc'"));
            if ($remaining && intval($remaining['count']) === 0) {
                mysqli_query($con,
                    "UPDATE userinfo SET rights=0 WHERE username='$username_esc' AND rights=1");
            }
        }
    }

    $updated = mysqli_fetch_assoc(mysqli_query($con,
        "SELECT bid, bbstitle, m1, m2, m3, m4 FROM boardinfo WHERE bid=$bid LIMIT 1"));
    return array(array('code' => '0', 'count' => '1'), $updated);
}

function jiekoufunc_toggleEmailVisible($con, $token, $params) {
    $a = jiekoufunc_token2user($con, $token);
    if (!$a) {
        return array(array('code' => '1', 'msg' => '会话超时，请重新登录。'));
    }
    $username = $a['username'];
    $username_esc = mysqli_real_escape_string($con, $username);
    $email_visible = isset($params['email_visible']) ? intval($params['email_visible']) : 0;

    $statement = "update userinfo set email_visible=$email_visible where username='$username_esc'";
    mysqli_query($con, $statement);
    if (mysqli_error($con)) {
        return array(array('code' => '1', 'error' => mysqli_error($con)));
    }
    return array(array('code' => '0'));
}

function jiekoufunc_verifiedCount($con) {
    if (!CAPUBBS_ENABLE_EMAIL_VERIFY) {
        return array(array('count' => '0'));
    }
    $result = mysqli_fetch_array(mysqli_query($con, "SELECT COUNT(*) as cnt FROM userinfo WHERE verified=1"));
    $count = intval($result['cnt']);
    return array(array('count' => strval($count)));
}
