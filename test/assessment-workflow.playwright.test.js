import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const frontendRequire=createRequire(new URL('../frontend/package.json',import.meta.url));
const { createServer }=await import(pathToFileURL(frontendRequire.resolve('vite')).href);

process.env.NODE_ENV='test';
const testUrl=new URL(process.env.TEST_DATABASE_URL||'http://invalid');
if(process.env.AI_CLUB_ISOLATED_TEST!=='1'||testUrl.protocol!=='postgresql:'||testUrl.hostname!=='127.0.0.1'||!testUrl.port||testUrl.pathname!=='/aiclub_ephemeral')
  throw new Error('Run via the isolated PostgreSQL test suite only.');
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;

const webPort=await new Promise((resolve,reject)=>{
  const server=net.createServer();
  server.once('error',reject);
  server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(error=>error?reject(error):resolve(port));});
});
process.env.ALLOWED_ORIGINS='http://127.0.0.1:'+webPort;
const {statement,now}=await import('../server/assessment-store.js');
const {hashPassword}=await import('../server/passwords.js');
const {PERMISSIONS}=await import('../server/permissions.js');
const {createApp}=await import('../server/app.js');
const {closePool}=await import('../server/pg.js');

test('Playwright admin question review and student assessment attempt workflow',async t=>{
  const adminId='pw-assessment-admin',studentId='pw-assessment-student',password='Assessment-Playwright-42!';
  const createdAt=now();
  for(const [id,member,email,name,role,permissions] of [
    [adminId,'PW-ADMIN','pw-admin@assessment.test','Playwright Admin','admin',[PERMISSIONS.SUPER_ADMIN]],
    [studentId,'PW-001','pw-student@assessment.test','Playwright Student','student',[]],
  ])await statement('INSERT INTO users (id,member_id,email,name,password_hash,role,status,permissions,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,member,email,name,await hashPassword(password),role,'active',JSON.stringify(permissions),false,createdAt,createdAt);
  await statement('INSERT INTO student_profiles (user_id,academic_year,department,created_at,updated_at) VALUES (?,?,?,?,?)').run(studentId,2,'AI',createdAt,createdAt);

  const apiServer=createApp().listen(0,'127.0.0.1');
  await new Promise(resolve=>apiServer.once('listening',resolve));
  const apiUrl='http://127.0.0.1:'+apiServer.address().port;
  const vite=await createServer({root:'frontend',configFile:'frontend/vite.config.js',mode:'development',server:{host:'127.0.0.1',port:webPort,strictPort:true,proxy:{'/api':{target:apiUrl,changeOrigin:false}}}});
  let browser;
  try{
    await vite.listen();
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome-stable',headless:true,args:['--no-sandbox']});
    const adminContext=await browser.newContext(),adminPage=await adminContext.newPage();
    const studentContext=await browser.newContext(),studentPage=await studentContext.newPage();
    adminPage.setDefaultTimeout(8000);studentPage.setDefaultTimeout(8000);
    const base='http://127.0.0.1:'+webPort;
    const login=async(page,identifier)=>{
      await page.goto(base+'/login');
      await page.locator('#portal-identifier').fill(identifier);
      await page.locator('#portal-password').fill(password);
      await page.getByRole('button',{name:'Sign in'}).click();
    };
    const checkLayout=async(page,label)=>{
      const layout=await page.evaluate(()=>{
        const viewport=window.innerWidth;
        const offenders=[...document.querySelectorAll('body *')].map(element=>({element,right:element.getBoundingClientRect().right}))
          .filter(item=>item.right>viewport+1).sort((a,b)=>b.right-a.right).slice(0,6)
          .map(({element,right})=>`${element.tagName.toLowerCase()}.${String(element.className||'').trim().replace(/\s+/g,'.')} right=${Math.round(right)} text="${(element.textContent||'').trim().slice(0,40)}"`);
        return {viewport,document:Math.max(document.documentElement.scrollWidth,document.body?.scrollWidth||0),offenders};
      });
      assert.ok(layout.document<=layout.viewport+1,`${label} overflows horizontally at ${layout.viewport}px: ${layout.document}px\n${layout.offenders.join('\n')}`);
    };

    await login(adminPage,'PW-ADMIN');
    await adminPage.waitForURL('**/admin/dashboard');
    await adminPage.goto(base+'/admin/assessments');
    await adminPage.getByRole('heading',{name:'Assessments.'}).waitFor();
    await adminPage.setViewportSize({width:1440,height:900});await checkLayout(adminPage,'admin assessments desktop');
    await adminPage.setViewportSize({width:390,height:844});await checkLayout(adminPage,'admin assessments mobile');
    await adminPage.setViewportSize({width:1440,height:900});
    await adminPage.getByRole('tab',{name:'Question banks'}).click();
    await adminPage.getByLabel('Bank name').fill('Playwright Assessment QA Bank');
    await adminPage.getByRole('button',{name:'Create bank'}).click();
    await adminPage.getByRole('heading',{name:'Add a question'}).waitFor();
    const questionForm=adminPage.locator('form.assessment-form');
    await questionForm.getByLabel('Difficulty').selectOption('EASY');
    await questionForm.getByLabel('Question', {exact:true}).fill('What does AI stand for in this Playwright assessment?');
    await questionForm.getByRole('textbox',{name:'Option A'}).fill('Artificial Intelligence');
    await questionForm.getByRole('textbox',{name:'Option B'}).fill('Automated Internet');
    await questionForm.getByRole('textbox',{name:'Option C'}).fill('Applied Interface');
    await questionForm.getByRole('textbox',{name:'Option D'}).fill('Advanced Input');
    await questionForm.getByRole('combobox',{name:/Correct answer/}).selectOption('0');
    await questionForm.getByLabel('Subject').fill('Artificial Intelligence');
    await questionForm.getByLabel('Topic').fill('Foundations');
    await questionForm.getByLabel('Answer explanation').fill('AI stands for Artificial Intelligence.');
    await questionForm.getByRole('button',{name:'Add question for review'}).click();
    await adminPage.getByText('Question added.').waitFor();
    const questionList=await adminPage.evaluate(async()=>{
      const banks=await (await fetch('/api/assessments/admin/banks')).json();
      const bank=banks.items.find(item=>item.title==='Playwright Assessment QA Bank');
      return bank?await (await fetch('/api/assessments/admin/banks/'+bank.id+'/questions')).json():{error:'bank not listed'};
    });
    assert.equal(questionList.items?.length,1,JSON.stringify(questionList));
    const questionRow=adminPage.locator('.assessment-question-item').filter({hasText:'What does AI stand for in this Playwright assessment?'});
    await questionRow.waitFor({timeout:3000}).catch(async()=>{throw new Error('Question API row exists, but the bank workspace did not render it: '+(await adminPage.locator('body').innerText()).slice(-2500));});
    assert.match(await questionRow.innerText(),/pending/);
    await questionRow.getByRole('button',{name:'Approve',exact:true}).click();
    await adminPage.getByText('Question approved.').waitFor();

    await adminPage.getByRole('tab',{name:'Create assessment'}).click();
    await adminPage.getByRole('heading',{name:'Create a new assessment'}).waitFor();
    await adminPage.getByLabel('Title',{exact:true}).fill('Playwright assessment workflow');
    await adminPage.getByLabel('Question bank').selectOption({label:'Playwright Assessment QA Bank (1 stored questions)'});
    await adminPage.getByLabel('Total questions').fill('1');
    await adminPage.getByLabel('Easy questions').fill('1');
    await adminPage.getByLabel('Medium questions').fill('0');
    await adminPage.getByLabel('Hard questions').fill('0');
    await adminPage.getByRole('button',{name:'Generate preview'}).click();
    await adminPage.getByText('Correct answer: Artificial Intelligence').waitFor();
    await adminPage.getByRole('button',{name:'Save draft'}).click();
    await adminPage.getByText('Assessment draft saved. Publish it when ready.').waitFor();
    await adminPage.getByRole('heading',{name:'Playwright assessment workflow'}).waitFor();
    adminPage.once('dialog',dialog=>dialog.accept());
    await adminPage.locator('.assessment-list-card').filter({hasText:'Playwright assessment workflow'}).getByRole('button',{name:'Publish Assessment'}).click();
    await adminPage.getByText('Assessment updated.').waitFor();

    await login(studentPage,'PW-001');
    await studentPage.waitForURL('**/student/dashboard');
    await studentPage.goto(base+'/student/assessments');
    await studentPage.getByText('Playwright assessment workflow',{exact:true}).waitFor();
    await studentPage.setViewportSize({width:390,height:844});await checkLayout(studentPage,'student assessments mobile');
    await studentPage.setViewportSize({width:1440,height:900});await checkLayout(studentPage,'student assessments desktop');
    await studentPage.getByRole('link',{name:'Start assessment'}).click();
    await studentPage.getByRole('heading',{name:'Playwright assessment workflow'}).waitFor();
    studentPage.once('dialog',dialog=>dialog.accept());
    await studentPage.getByRole('button',{name:'Start assessment'}).click();
    await studentPage.waitForURL('**/student/assessments/attempt/**',{timeout:5000}).catch(async()=>{throw new Error('Could not start browser assessment: '+studentPage.url()+' '+(await studentPage.locator('body').innerText()).slice(-1600));});
    await studentPage.getByText('What does AI stand for in this Playwright assessment?',{exact:true}).waitFor();
    await studentPage.setViewportSize({width:390,height:844});await checkLayout(studentPage,'student attempt mobile');
    await studentPage.setViewportSize({width:1440,height:900});
    await studentPage.locator('label').filter({hasText:'Artificial Intelligence'}).click();
    await studentPage.getByText('Saved',{exact:true}).waitFor({timeout:5000});
    studentPage.once('dialog',dialog=>dialog.accept());
    await studentPage.getByRole('button',{name:'Submit assessment'}).click();
    await studentPage.getByRole('heading',{name:'Assessment submitted.'}).waitFor();
    const attemptId=new URL(studentPage.url()).pathname.split('/').at(-1);
    assert.ok(attemptId);

    await adminPage.goto(base+'/admin/assessment-review/attempt/'+attemptId);
    await adminPage.getByRole('heading',{level:1,name:'Playwright Student'}).waitFor();
    await adminPage.getByText('Exact assigned question and answer review').waitFor();
    await adminPage.setViewportSize({width:390,height:844});await checkLayout(adminPage,'admin individual review mobile');
    await adminPage.setViewportSize({width:1440,height:900});await checkLayout(adminPage,'admin individual review desktop');
    await adminPage.getByText('What does AI stand for in this Playwright assessment?',{exact:true}).waitFor();
    await adminPage.locator('.assessment-review-option.is-correct').getByText('Correct',{exact:true}).waitFor();
    await t.diagnostic('Playwright completed question authoring, approval, assessment publication, student submission and administrator review.');
    await studentContext.close();
    await adminContext.close();
  }finally{
    await browser?.close();
    await vite.close();
    await new Promise(resolve=>apiServer.close(resolve));
    await closePool();
  }
});
