import assert from "node:assert/strict";
const base=process.env.API_URL||"http://127.0.0.1:3018";
async function api(path,body,actor){
 const res=await fetch(base+"/api/"+path,{method:body?"POST":"GET",headers:{"Content-Type":"application/json",...actor?{Authorization:"Bearer "+actor.token}:{}},body:body?JSON.stringify(body):undefined});
 assert.ok(res.ok,path+" "+res.status);return res.json();
}
const {customers:[c],restaurants:[k]}=await api("eval/actors",{riders:0,restaurants:1,customers:1,near:{lat:28.62,lng:77.21}});
const {menu}=await api("catalog/restaurants/"+k.id,null,c);
const order=await api("orders",{restaurant_id:k.id,items:[{menu_item_id:menu[0].id,quantity:1}],delivery_address:"Model check",delivery_lat:28.625,delivery_lng:77.21},c);
try{
 for(const question of ["Why is my order late?","Where is my order?"]){
 let reply;
 for(let i=0;i<8;i++){
 reply=await api("support/ask",{order_id:order.id,question},c);
 if(reply.source==="ollama-intent")break;
 await new Promise(resolve=>setTimeout(resolve,2000));
 }
 console.log(question,reply.source,reply.answer);
 assert.equal(reply.source,"ollama-intent");
 assert.equal(reply.delay_reason,"Payment pending");
 assert.match(reply.answer,/placed/i);
 }
}finally{await api("orders/"+order.id+"/status",{status:"CANCELLED"},c)}
