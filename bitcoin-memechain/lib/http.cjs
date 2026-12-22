function json(res,status,body){
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.statusCode=status;
  res.end(JSON.stringify(body));
}
function method(req,res,allowed){
  if(!allowed.includes(req.method)){res.setHeader('Allow',allowed.join(', '));json(res,405,{error:'Method not allowed.'});return false;}return true;
}
function getHeader(req,name){const v=req.headers?.[name];return Array.isArray(v)?v[0]:String(v||'');}
function parseBody(req){
  const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
  if(!body||Array.isArray(body)||typeof body!=='object'||JSON.stringify(body).length>8192)throw new Error('Invalid request');
  return body;
}
module.exports={json,method,getHeader,parseBody};
