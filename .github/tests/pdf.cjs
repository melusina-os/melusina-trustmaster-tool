// Run from the checkout with Playwright and the output of PearlKit's
// stamp/check-trustmaster.sh. No fixture or issuer key gets published.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {join,resolve} = require('node:path');
const {pathToFileURL} = require('node:url');

(async () => {
  const dir = process.argv[2];
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM || undefined});
  try {
    const page = await browser.newPage({viewport:{width:980,height:1024}});
    const requests = [];
    page.on('request', r => { if (!r.url().startsWith('file:')) requests.push(r.url()); });
    page.setDefaultTimeout(4000);
    await page.goto(pathToFileURL(resolve('verify/pdf/index.html')).href);
    const pdf = join(dir,'guide.pdf'), proof = join(dir,'guide.proof.json');
    const key = await fs.readFile(join(dir,'issuer.txt'),'utf8');
    const select = (name, data) => page.locator('#'+name).setInputFiles(data);
    const check = async state => {
      assert.equal(await page.locator('#result').isVisible(), false);
      await page.click('#submit');
      await page.locator('#result[data-state='+state+']').waitFor({state:'visible'});
    };
    await select('document',pdf);
    await select('proof',proof);
    await page.fill('#issuer',key);
    await check('pass');
    assert.match(await page.innerText('#values'),/guide-72/);
    if (process.argv[3]) await page.screenshot({path:process.argv[3],fullPage:true});
    await page.setViewportSize({width:320,height:680});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.fill('#issuer','11111111111111111111111111111112');
    await check('fail');
    await page.fill('#issuer',key);
    const pdfBytes = await fs.readFile(pdf);
    pdfBytes[100] ^= 1;
    await select('document',{name:'changed.pdf',mimeType:'application/pdf',buffer:pdfBytes});
    await check('fail');
    await select('document',pdf);
    const raw = await fs.readFile(proof,'utf8');
    const obj = JSON.parse(raw);
    const receipt = JSON.parse(Buffer.from(obj.stamp,'base64'));
    receipt.seal.signature += 'A';
    obj.stamp = Buffer.from(JSON.stringify(receipt)).toString('base64');
    for (const damaged of [JSON.stringify(obj), raw.replace('guide-72','guide-73'), '{"stamp":"",'+raw.slice(1)]) {
      await select('proof',{name:'changed.json',mimeType:'application/json',buffer:Buffer.from(damaged)});
      await check('fail');
    }
    await select('proof',proof);
    await check('pass');
    assert.deepEqual(requests, []);
    console.log('Passed offline PDF, issuer, receipt, duplicate field, stale result, privacy and mobile checks.');
  } finally { await browser.close(); }
})().catch(err => {console.error(err); process.exitCode = 1;});
