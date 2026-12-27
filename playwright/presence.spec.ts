import {test,expect} from "@playwright/test";
test("a silent nearest rider expires after sixty seconds",async({request})=>{
 test.setTimeout(90000);
 const base=(process.env.API_URL||"http://127.0.0.1:3001")+"/api/";
 const near={lat:25+Math.random(),lng:76};
 const actors=await (await request.post(base+"eval/actors",{data:{near,riders:2,customers:1,restaurants:1,rider_capacity:1}})).json();
 const [silent,live]=actors.riders,k=actors.restaurants[0],buyer=actors.customers[0];
 const headers=(a:{token:string})=>({Authorization:"Bearer "+a.token});
 await new Promise(resolve=>setTimeout(resolve,61000));
 const riders=(id:string)=>base+"riders/"+id;
 const ping=await request.post(riders(live.id)+"/location",{headers:headers(live),data:{...near,lat:near.lat+.002}});
 expect(ping.ok()).toBeTruthy();
 const item=(await (await request.get(base+"catalog/restaurants/"+k.id,{headers:headers(buyer)})).json()).menu[0];
 const o=await(await request.post(base+"orders",{headers:headers(buyer),data:{restaurant_id:k.id,items:[{menu_item_id:item.id,quantity:1}],delivery_address:"Presence test",delivery_lat:near.lat,delivery_lng:near.lng}})).json();
 const status=base+"orders/"+o.id+"/status";
 try{
  await request.post(base+"payments/mock/complete",{headers:headers(buyer),data:{order_id:o.id}});
  for(const s of ["ACCEPTED","READY"])expect((await request.post(status,{headers:headers(k),data:{status:s}})).ok()).toBeTruthy();
  const offers=async(a:{id:string,token:string})=>(await (await request.get(riders(a.id)+"/offers",{headers:headers(a)})).json()).offers;
  await expect.poll(async()=>(await offers(live))[0]?.order_id,{timeout:8000}).toBe(o.id);
  expect(await offers(silent)).toHaveLength(0);
 }finally{
  await request.post(status,{headers:headers(buyer),data:{status:"CANCELLED"}});
  await request.post(riders(live.id)+"/offline",{headers:headers(live)});
 }
});
