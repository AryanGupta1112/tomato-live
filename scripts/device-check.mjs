import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
// Run only against a private demo instance with the device owner's consent.
// No location override, trace, screenshot or coordinate logging.
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||"msedge",headless:false});
try{
 const page=await browser.newPage();
 const origin="http://localhost:3002";
 await page.context().grantPermissions(["geolocation"],{origin});
 await page.goto(origin+"/rider");
 await page.getByLabel("Email").fill("rider@tomato.live");
 await page.getByLabel("Password").fill("tomato-demo-123");
 await page.getByRole("button",{name:"Sign in"}).click();
 await page.getByLabel("Location source").selectOption("gps");
 const online=page.getByRole("button",{name:"Go online"});
 const offline=page.getByRole("button",{name:"Go offline"});
 try{
  const fix=page.waitForResponse(r=>r.url().endsWith("/location"),{timeout:50000});
  await online.click();
  const response=await fix;
  assert.ok(response.ok());
  const {lat,lng}=await response.json();
  assert.ok(Number.isFinite(lat)&&Number.isFinite(lng));
  console.log("Device fix recorded by local API");
 }catch{
  console.error("Location check failed:",await page.locator("main [role=alert]").first().textContent({timeout:1500}).catch(()=>"No response"));
  process.exitCode=1;
 }finally{
  if(await offline.isVisible())await Promise.all([page.waitForResponse(r=>r.url().endsWith("/offline")),offline.click()]);
 }
}finally{await browser.close()}
