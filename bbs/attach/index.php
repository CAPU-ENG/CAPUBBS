<?php
    include("../lib/mainfunc.php");
    $maxsize = 5; // MB，与新论坛编辑器的限制一致
    header('content-type: application/json');
    // 先验证登录，未登录的文件不写入附件目录
    $user = getuser();
    if($user['username'] === ''){
        reportWithCode(3, '请先登录');
    }
    if(!isset($_FILES['file']) || !is_string($_FILES['file']['name'])){
        reportWithCode(4, '未收到附件');
    }
    $error = $_FILES['file']['error'];
    if($error === UPLOAD_ERR_INI_SIZE || $error === UPLOAD_ERR_FORM_SIZE || $_FILES['file']['size'] > ($maxsize * 1048576)){
        reportWithCode(1, '附件超过 ' . $maxsize . 'MB，无法上传');
    }
    if($error !== UPLOAD_ERR_OK){
        reportWithCode(4, '附件未完整上传，请重试');
    }
    // 按日期分文件夹：bbs/attachment/YYYY/MM/
    $datePath = date('Y') . '/' . date('m') . '/';
    $folder = '../attachment/' . $datePath;
    if(!is_dir($folder)){
        if (!mkdir($folder, 0755, true)) {
            reportWithCode(2, '附件保存失败');
        }
    }
    $filename = sha1(@microtime()) . '.attach';
    $name = $_FILES['file']['name'];
    $name=str_replace("%", "%25", $name);
    if(!move_uploaded_file($_FILES["file"]["tmp_name"], $folder.$filename)){
        reportWithCode(2, '附件保存失败');
    }
    $result=mainfunc(array(
    "ask"=>"attach",
    "path"=>$datePath . $filename,
    "filename"=>$name));
    $result=$result[0];
    if($result['code']=='0' && !capubbs_storage_push($folder.$filename, 'application/octet-stream')){
        // The copy on object storage failed: undo the attachment record and the local file.
        mainfunc(array("ask"=>"delattach", "id"=>$result['msg']));
        $result=array("code"=>"2", "msg"=>"error: storage failed");
    }
    if($result['code']=='0'){
        $ans=array(
        "code"=>$result['code'],
        "id"=>$result['msg']);
    }else{
        $ans=array(
        "code"=>$result['code'],
        "msg"=>$result['msg']);
        unlink($folder.$filename);
    }
    echo(json_encode($result));
    function reportWithCode($code, $msg){
        $result=array("code"=>$code, "msg"=>$msg);
        echo(json_encode($result));
        exit();
    }
?>
