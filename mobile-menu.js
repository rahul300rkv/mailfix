/* MailFix shared mobile drawer + Ctrl+K Quick Tool Search */
(function(){

  /* Sitewide Dark / Light Theme Persistence */
  var THEME_KEY='mailfix_theme';
  var MOON_SVG='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  var SUN_SVG='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41"/></svg>';
  function getStoredTheme(){
    try{return (window.localStorage.getItem(THEME_KEY)||'').replace(/"/g,'');}catch(e){return '';}
  }
  function saveStoredTheme(t){
    try{window.localStorage.setItem(THEME_KEY,t);}catch(e){}
  }
  function applySiteTheme(t){
    var dark=(t==='dark');
    document.documentElement.setAttribute('data-theme',dark?'dark':'light');
    var meta=document.querySelector('meta[name="theme-color"]');
    if(meta)meta.setAttribute('content',dark?'#120D0F':'#6E1E33');
    var btn=document.getElementById('mfThemeBtn');
    if(btn){
      btn.innerHTML=dark?SUN_SVG:MOON_SVG;
      btn.setAttribute('aria-label',dark?'Switch to light mode':'Switch to dark mode');
      btn.setAttribute('title',dark?'Switch to light mode':'Switch to dark mode');
      btn.setAttribute('aria-pressed',dark?'true':'false');
    }
    try{window.dispatchEvent(new CustomEvent('mf-theme-change',{detail:{theme:dark?'dark':'light'}}));}catch(e){}
  }
  (function(){
    var saved=getStoredTheme();
    if(saved==='dark'||saved==='light'){
      applySiteTheme(saved);
    }else if(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches){
      applySiteTheme('dark');
    }else{
      applySiteTheme('light');
    }
  })();

  var TOOLS=[
    {t:'🎞️ Video to GIF Converter (2MB / 5MB / 8MB Cap)',u:'/video-to-gif',c:'Client Video',k:'mp4 webm mov to gif discord slack size limit'},
    {t:'✂️ Video Trimmer & Size Limiter',u:'/video-trimmer',c:'Client Video',k:'cut trim clip whatsapp 16mb discord 10mb browser'},
    {t:'🪄 AI Background Remover (Transparent PNG)',u:'/remove-background',c:'Client AI',k:'bg remover cutout transparent png white passport'},
    {t:'✨ Image to Prompt Generator',u:'/image-to-prompt',c:'AI Studio',k:'image to prompt midjourney flux describe photo'},
    {t:'🔄 Image Converter (JPG, PNG & WebP)',u:'/image-converter',c:'Client Image',k:'convert jpg png webp format'},
    {t:'📐 Social & Custom Image Resizer',u:'/image-resizer',c:'Client Image',k:'resize pixels instagram youtube banner passport'},
    {t:'🧾 GST Invoice Format & Generator (PDF & Excel)',u:'/gst-invoice',c:'Business',k:'gst invoice format excel pdf bill template hsn sac cgst sgst igst upi'},
    {t:'📑 Merge PDF Files Online',u:'/merge-pdf',c:'Client PDF',k:'combine join pdf files browser'},
    {t:'✂️ Split PDF & Extract Pages',u:'/split-pdf',c:'Client PDF',k:'extract pages range zip pdf'},
    {t:'🗜️ Compress PDF Size (KB/MB)',u:'/compress-pdf',c:'Client PDF',k:'reduce shrink pdf kb mb exam portal'},
    {t:'🖼️ Image Compressor & WebP/JPG Converter',u:'/image-compressor',c:'Client Image',k:'compress photo jpg png webp resize kb'},
    {t:'🗂️ Images to PDF Converter',u:'/image-to-pdf',c:'Client PDF',k:'jpg png to pdf'},
    {t:'📄 PDF to JPG / PNG Images',u:'/pdf-to-image',c:'Client PDF',k:'pdf to image png jpg zip'},
    {t:'🎓 CGPA to Percentage Calculator (CBSE, VTU, DU)',u:'/cgpa-to-percentage',c:'Student',k:'cgpa to percentage calculator cbse 9.5 vtu aicte gtu sppu sgpa'},
    {t:'📐 Exam Photo & Signature Resizer',u:'/photo-resizer',c:'Client Image',k:'upsc ssc passport photo signature kb pixel'},
    {t:'🌐 What Is My IP & IP Geo Lookup',u:'/ip-lookup',c:'Network Tool',k:'my ip ipify ipinfo geolocation asn isp carrier ipv4 ipv6'},
    {t:'📷 QR Code & PhonePe / UPI QR Generator',u:'/qr-generator',c:'Client Tool',k:'qr code upi phonepe gpay wifi vcard'},
    {t:'🔧 JSON Formatter, Validator & CSV/YAML',u:'/json-tools',c:'Developer',k:'json format validate minify csv yaml'},
    {t:'🔍 Free Keyword Planner & Google Suggest Miner',u:'/keyword-planner',c:'SEO Tool',k:'keyword planner google autocomplete suggestqueries mulank youtube csv'},
    {t:'🎬 Instagram Reels & Video Downloader',u:'/instagram-video-downloader',c:'Social Video',k:'instagram reels video downloader mp4 fastvideosave'},
    {t:'🎵 Instagram Audio & MP3 Extractor',u:'/instagram-audio-downloader',c:'Social Video',k:'instagram audio mp3 extractor video to wav local'},
    {t:'🖼️ Instagram Photo & Carousel Downloader',u:'/instagram-photo-downloader',c:'Social Video',k:'instagram photo carousel downloader jpg hd'},
    {t:'⏳ Instagram Stories Downloader',u:'/instagram-stories-downloader',c:'Social Video',k:'instagram stories downloader anonymous'},
    {t:'👤 Instagram Profile Picture (DP) Downloader',u:'/instagram-profile-picture-downloader',c:'Social Video',k:'instagram profile picture dp downloader hd'},
    {t:'📘 Facebook Video & Reel Downloader',u:'/facebook-video-downloader',c:'Social Video',k:'facebook video reel downloader hd mp4 fb.watch'},
    {t:'𝕏 Twitter / X Video & GIF Downloader',u:'/twitter-video-downloader',c:'Social Video',k:'twitter x video gif photo downloader mp4'},
    {t:'📧 Hinglish AI Email Fixer',u:'/',c:'AI Writing',k:'email fixer rewrite polite formal'},
    {t:'🔤 Hinglish to English Email Converter',u:'/hinglish-to-english-email-converter',c:'Email Guide',k:'hinglish to english email converter template'},
    {t:'🗓️ Leave Application Email (Hinglish)',u:'/leave-application-email-hinglish',c:'Email Guide',k:'leave application email hinglish sick urgent manager'},
    {t:'📈 Salary Hike Request Email India',u:'/salary-hike-request-email-india',c:'Email Guide',k:'salary hike request appraisal increment email india'},
    {t:'📄 Resignation Email with Notice Period',u:'/resignation-email-with-notice-period-india',c:'Email Guide',k:'resignation email notice period early release buyout india'},
    {t:'✉️ HR Email Generator',u:'/hr-email-generator',c:'AI Writing',k:'hr leave salary increment mail'},
    {t:'🎓 Job Application Email Writer',u:'/job-application',c:'AI Writing',k:'fresher job cover email'},
    {t:'🏛️ Sarkari Letter Generator',u:'/sarkari-letter',c:'AI Writing',k:'bank rti electricity govt application'},
    {t:'🚪 Resignation Letter Kit',u:'/resignation',c:'AI Writing',k:'resign notice period relieving'},
    {t:'📱 WhatsApp Business (Dhanda)',u:'/whatsapp-dhanda',c:'AI Writing',k:'whatsapp payment reminder quote hinglish'},
    {t:'✍️ AI Paraphrase Tool',u:'/paraphrase',c:'AI Writing',k:'rewrite fluency formal'},
    {t:'🏠 Rent Receipt Generator (HRA)',u:'/rent-receipt',c:'Tax & Docs',k:'hra rent receipt pdf'},
    {t:'📑 Form 12BB Declaration Generator',u:'/form-12bb',c:'Tax & Docs',k:'form 12bb investment declaration'},
    {t:'💰 CTC to In-Hand Salary Calculator',u:'/ctc-calculator',c:'Salary',k:'take home ctc salary 2026'},
    {t:'🧩 Salary Breakup Calculator',u:'/salary-breakup-calculator',c:'Salary',k:'basic hra pf ctc split'},
    {t:'📄 Salary Slip / Payslip Generator',u:'/salary-slip-calculator',c:'Salary',k:'payslip pdf'},
    {t:'📈 Increment & Hike Calculator',u:'/increment-calculator',c:'Salary',k:'hike percentage salary increment'},
    {t:'⚖️ Job Offer Comparison Calculator',u:'/job-offer-comparison',c:'Salary',k:'compare two offers ctc'},
    {t:'🏙️ City Salary & Cost Comparison',u:'/city-compare',c:'Salary',k:'bangalore mumbai delhi indore pune'},
    {t:'🎁 Gratuity Calculator (CTC 4.81% & Limit)',u:'/gratuity-calculator',c:'Salary',k:'gratuity 15/26 ctc 20 lakh 25 lakh eligibility'},
    {t:'🧾 Full & Final Settlement Calculator',u:'/full-and-final-settlement',c:'Salary',k:'fnf exit gratuity leave notice'},
    {t:'💼 Notice Period Buyout Calculator',u:'/notice-period-calculator',c:'Salary',k:'shortfall buyout gst notice'},
    {t:'🏖️ Leave Encashment Calculator',u:'/leave-encashment',c:'Salary',k:'earned leave exemption'},
    {t:'📊 Income Tax Calculator (ITR 2026–27)',u:'/itr-calculator',c:'Tax',k:'old vs new regime tax slab'},
    {t:'🏠 HRA Exemption Calculator',u:'/hra-calculator',c:'Tax',k:'section 10 13a rent metro'},
    {t:'🏠 Home Loan Tax Benefit Calculator',u:'/home-loan-tax-benefit-calculator',c:'Tax',k:'24b 80c second home loan'},
    {t:'🏦 EPF / PF Calculator',u:'/pf-calculator',c:'PF & Pension',k:'epf admin charges interest'},
    {t:'🏦 PF Transfer Form 13 Guide',u:'/pf-transfer-guide',c:'Guide',k:'epfo one member form 13'},
    {t:'🛡️ NPS Pension Calculator',u:'/nps-calculator',c:'PF & Pension',k:'nps tier 1 corpus'},
    {t:'🎯 Retirement Corpus Calculator',u:'/retirement-calculator',c:'Finance',k:'inflation pension retirement'},
    {t:'📈 SIP & Step-Up Wealth Calculator',u:'/sip-calculator',c:'Finance',k:'mutual fund post office rd sip'},
    {t:'💳 Loan EMI Calculator',u:'/emi-calculator',c:'Finance',k:'home car personal reducing emi'},
    {t:'📉 Loan Prepayment & Prepay vs SIP Sliders',u:'/loan-prepayment-calculator',c:'Finance',k:'extra emi prepayment savings sip chart usd inr'},
    {t:'🏠 Rent vs Buy House Calculator',u:'/rent-vs-buy-calculator',c:'Finance',k:'buy house vs rent'},
    {t:'📘 8th Pay Commission Tools & Guides',u:'/8th-pay-commission-tools',c:'8th CPC',k:'fitment factor arrears da pension pay matrix'},
    {t:'🚗 Vehicle Scrap Value Calculator',u:'/vehicle-scrappage',c:'Utility',k:'car bike scrap value india'},
    {t:'📅 Date, Age & Working Days Calculator',u:'/date-calculator',c:'Utility',k:'age days difference'},
    {t:'💪 Health Calculators (BMI, BMR, TDEE)',u:'/health-calculator',c:'Health',k:'bmi bmr calorie body fat'},
    {t:'🍼 Pregnancy EDD Calculator',u:'/edd-calculator',c:'Health',k:'due date week'},
    {t:'🇨🇦 Canada CRS Score Calculator',u:'/crs-calculator',c:'Immigration',k:'express entry score'},
    {t:'📖 GST Tax Invoice Rules & HSN Guide',u:'/gst-invoice-guide',c:'Guide',k:'rule 46 hsn e-invoice'},
    {t:'📘 Professional Tax Slabs by State',u:'/professional-tax-india',c:'Guide',k:'mp gujarat kerala odisha wb pt'},
    {t:'📘 Income Tax Slabs Tax Year 2026–27',u:'/income-tax-slabs',c:'Guide',k:'slab rate'},
    {t:'📘 Gratuity Rules & Eligibility India',u:'/gratuity-rules-india',c:'Guide',k:'5 years limit formula'},
    {t:'🗺️ All Tools Directory (Sitemap)',u:'/sitemap',c:'Directory',k:'all tools list'}
  ];

  function setupCommandPalette(){
    if(document.getElementById('mfCmdBackdrop'))return;
    var bd=document.createElement('div');
    bd.id='mfCmdBackdrop';bd.className='mf-cmd-backdrop';bd.setAttribute('role','dialog');bd.setAttribute('aria-modal','true');bd.setAttribute('aria-label','Quick tool search');
    bd.innerHTML='<div class="mf-cmd-modal">'
      +'<div class="mf-cmd-head">'
      +'<input type="search" id="mfCmdInput" class="mf-cmd-input" placeholder="Search 80+ tools & calculators (e.g. GST, Merge PDF, Compress, CTC)..." autocomplete="off"/>'
      +'<button type="button" id="mfCmdClose" class="mf-cmd-close" aria-label="Close search">Esc</button>'
      +'</div>'
      +'<div id="mfCmdList" class="mf-cmd-list"></div>'
      +'<div class="mf-cmd-foot"><span>🔒 Document &amp; PDF tools run 100% locally in your browser</span><span>↑↓ Navigate · Enter Open</span></div>'
      +'</div>';
    document.body.appendChild(bd);

    var inp=document.getElementById('mfCmdInput');
    var list=document.getElementById('mfCmdList');
    var activeIdx=0,visible=[];

    function renderList(q){
      var terms=(q||'').trim().toLowerCase().split(/\s+/).filter(Boolean);
      visible=TOOLS.filter(function(item){
        if(!terms.length)return true;
        var hay=(item.t+' '+item.c+' '+item.k+' '+item.u).toLowerCase();
        return terms.every(function(term){return hay.indexOf(term)!==-1;});
      }).slice(0,18);
      if(activeIdx>=visible.length)activeIdx=0;
      list.innerHTML='';
      if(!visible.length){
        var empty=document.createElement('div');empty.style.cssText='padding:20px;text-align:center;font-size:13px;color:#525d52;font-weight:700';
        empty.textContent='No matching tool found. Try "GST", "PDF", "Compress", "CTC", or "HRA".';
        list.appendChild(empty);return;
      }
      visible.forEach(function(item,idx){
        var a=document.createElement('a');a.href=item.u;a.className='mf-cmd-item'+(idx===activeIdx?' is-active':'');
        var sp=document.createElement('span');sp.textContent=item.t;
        var cat=document.createElement('span');cat.className='mf-cmd-cat';cat.textContent=item.c;
        a.append(sp,cat);list.appendChild(a);
      });
    }

    function openSearch(prefill){
      bd.classList.add('is-open');
      if(typeof prefill==='string')inp.value=prefill;
      activeIdx=0;renderList(inp.value);
      setTimeout(function(){inp.focus();},20);
    }
    function closeSearch(){bd.classList.remove('is-open');}

    window.mailfixOpenSearch=openSearch;
    inp.addEventListener('input',function(){activeIdx=0;renderList(inp.value);});
    document.getElementById('mfCmdClose').addEventListener('click',closeSearch);
    bd.addEventListener('click',function(e){if(e.target===bd)closeSearch();});
    inp.addEventListener('keydown',function(e){
      if(e.key==='ArrowDown'){e.preventDefault();if(visible.length){activeIdx=(activeIdx+1)%visible.length;renderList(inp.value);}}
      else if(e.key==='ArrowUp'){e.preventDefault();if(visible.length){activeIdx=(activeIdx-1+visible.length)%visible.length;renderList(inp.value);}}
      else if(e.key==='Enter'&&visible[activeIdx]){e.preventDefault();window.location.href=visible[activeIdx].u;}
      else if(e.key==='Escape'){closeSearch();}
    });
    document.addEventListener('keydown',function(e){
      var tag=(e.target&&e.target.tagName)||'';
      var editing=tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||(e.target&&e.target.isContentEditable);
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
        e.preventDefault();
        if(bd.classList.contains('is-open'))closeSearch();else openSearch('');
      }else if(e.key==='/'&&!editing&&!bd.classList.contains('is-open')){
        e.preventDefault();openSearch('');
      }else if(e.key==='Escape'&&bd.classList.contains('is-open')){
        closeSearch();
      }
    });
    document.addEventListener('click',function(e){
      var trig=e.target.closest('[data-open-search]');
      if(trig){e.preventDefault();openSearch('');}
    });
  }

  function init(){
    setupCommandPalette();
    var nav=document.querySelector('nav[aria-label="Primary"], nav');
    if(!nav)return;
    var navInner=nav.querySelector('.nav-inner')||nav.querySelector('.nav-container')||nav;
    var toggle=document.getElementById('mobileMenuBtn')||document.querySelector('.mobile-toggle, .hamburger, .mobile-menu-toggle');
    var themeBtn=document.getElementById('mfThemeBtn');
    if(!themeBtn){
      themeBtn=document.createElement('button');
      themeBtn.type='button';
      themeBtn.id='mfThemeBtn';
      themeBtn.className='mf-theme-btn';
      themeBtn.addEventListener('click',function(){
        var isDark=document.documentElement.getAttribute('data-theme')==='dark';
        var next=isDark?'light':'dark';
        saveStoredTheme(next);
        applySiteTheme(next);
      });
      if(toggle && toggle.parentNode){
        toggle.parentNode.insertBefore(themeBtn,toggle);
      }else{
        navInner.appendChild(themeBtn);
      }
      applySiteTheme(document.documentElement.getAttribute('data-theme')==='dark'?'dark':'light');
    }
    var svgIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
    if(!toggle){
      toggle=document.createElement('button');toggle.type='button';toggle.id='mobileMenuBtn';toggle.className='mobile-menu-toggle';
      toggle.setAttribute('aria-label','Open menu');toggle.setAttribute('aria-controls','mobilePanel');toggle.setAttribute('aria-expanded','false');
      toggle.innerHTML=svgIcon;
      navInner.appendChild(toggle);
    }else{
      toggle.classList.add('mobile-menu-toggle');
      toggle.setAttribute('aria-label','Open menu');
      toggle.setAttribute('aria-controls','mobilePanel');
      toggle.innerHTML=svgIcon;
    }
    var old=document.getElementById('mobilePanel');if(old)old.remove();
    var panel=document.createElement('aside');panel.id='mobilePanel';panel.className='mobile-menu-panel';panel.setAttribute('aria-label','Site navigation');panel.setAttribute('aria-hidden','true');panel.inert=true;
    panel.innerHTML=
      '<div class="mobile-menu-head"><a href="/" class="mobile-menu-brand">MailFix</a>'+
      '<button type="button" class="mobile-menu-close" id="closeMobileBtn" aria-label="Close menu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>'+
      '</div>'+
      '<div class="mobile-menu-body">'+
      '<a href="/sitemap" class="mobile-menu-cta">Explore All Tools →</a>'+
      '<button type="button" class="mobile-menu-search" data-open-search="1">🔍 Search All MailFix Tools</button>'+
      '<a href="/" class="mobile-menu-link">🏠 Home</a>'+
      '<a href="/about" class="mobile-menu-link">ℹ️ About MailFix</a>'+
      '<p class="mobile-menu-section">Writing &amp; Communication</p>'+
      '<a href="/" class="mobile-menu-link">📧 Hinglish Email Converter</a>'+
      '<a href="/hr-email-generator" class="mobile-menu-link">✉️ HR Email Generator</a>'+
      '<a href="/leave-application-email-hinglish" class="mobile-menu-link">🗓️ Leave Application Email</a>'+
      '<a href="/job-application" class="mobile-menu-link">🎓 Job Application Writer</a>'+
      '<a href="/resignation" class="mobile-menu-link">🚪 Resignation Letter Kit</a>'+
      '<a href="/salary-hike-request-email-india" class="mobile-menu-link">📈 Salary Hike Email</a>'+
      '<a href="/paraphrase" class="mobile-menu-link">✍️ Paraphrase Tool</a>'+
      '<a href="/whatsapp-dhanda" class="mobile-menu-link">📱 WhatsApp Business Writer</a>'+
      '<a href="/sarkari-letter" class="mobile-menu-link">🏛️ Sarkari Letter Generator</a>'+
      '<p class="mobile-menu-section">Finance, Tax &amp; Business</p>'+
      '<a href="/itr-calculator" class="mobile-menu-link">📊 Income Tax Calculator</a>'+
      '<a href="/hra-calculator" class="mobile-menu-link">🏠 HRA Calculator</a>'+
      '<a href="/gst-invoice" class="mobile-menu-link">🧾 GST Invoice Generator</a>'+
      '<a href="/form-12bb" class="mobile-menu-link">📝 Form 12BB Generator</a>'+
      '<a href="/rent-receipt" class="mobile-menu-link">📄 Rent Receipt Generator</a>'+
      '<a href="/emi-calculator" class="mobile-menu-link">💳 EMI Calculator</a>'+
      '<a href="/sip-calculator" class="mobile-menu-link">📈 SIP &amp; Step-Up Calculator</a>'+
      '<a href="/loan-prepayment-calculator" class="mobile-menu-link">📉 Loan Prepayment</a>'+
      '<a href="/pf-calculator" class="mobile-menu-link">🏦 EPF Calculator</a>'+
      '<a href="/nps-calculator" class="mobile-menu-link">🏦 NPS Calculator</a>'+
      '<a href="/gratuity-calculator" class="mobile-menu-link">💰 Gratuity Calculator</a>'+
      '<p class="mobile-menu-section">Salary, Career &amp; Workplace</p>'+
      '<a href="/ctc-calculator" class="mobile-menu-link">💰 CTC to In-Hand Calculator</a>'+
      '<a href="/increment-calculator" class="mobile-menu-link">📈 Salary Increment Calculator</a>'+
      '<a href="/salary-breakup-calculator" class="mobile-menu-link">🧾 Salary Breakup</a>'+
      '<a href="/salary-slip-calculator" class="mobile-menu-link">📄 Salary Slip Generator</a>'+
      '<a href="/job-offer-comparison" class="mobile-menu-link">⚖️ Job Offer Comparison</a>'+
      '<a href="/city-compare" class="mobile-menu-link">🏙️ City Salary Comparison</a>'+
      '<a href="/notice-period-calculator" class="mobile-menu-link">📅 Notice Period Buyout</a>'+
      '<a href="/leave-encashment" class="mobile-menu-link">🏖️ Leave Encashment</a>'+
      '<a href="/full-and-final-settlement" class="mobile-menu-link">✅ F&amp;F Settlement</a>'+
      '<a href="/retirement-calculator" class="mobile-menu-link">🌅 Retirement Calculator</a>'+
      '<p class="mobile-menu-section">PDF &amp; Document Tools</p>'+
      '<a href="/merge-pdf" class="mobile-menu-link">📑 Merge PDF</a>'+
      '<a href="/split-pdf" class="mobile-menu-link">✂️ Split PDF</a>'+
      '<a href="/compress-pdf" class="mobile-menu-link">🗜️ Compress PDF</a>'+
      '<a href="/image-to-pdf" class="mobile-menu-link">🗂️ Images to PDF</a>'+
      '<a href="/pdf-to-image" class="mobile-menu-link">📄 PDF to Images</a>'+
      '<a href="/json-tools" class="mobile-menu-link">🔧 JSON &amp; CSV Tools</a>'+
      '<p class="mobile-menu-section">Image &amp; Video Utilities</p>'+
      '<a href="/image-compressor" class="mobile-menu-link">🖼️ Image Compressor</a>'+
      '<a href="/image-converter" class="mobile-menu-link">🔄 Image Converter</a>'+
      '<a href="/image-resizer" class="mobile-menu-link">📐 Image Resizer</a>'+
      '<a href="/photo-resizer" class="mobile-menu-link">🪪 Photo &amp; Signature Resizer</a>'+
      '<a href="/remove-background" class="mobile-menu-link">🪄 Background Remover</a>'+
      '<a href="/image-to-prompt" class="mobile-menu-link">✨ Image to Prompt (AI)</a>'+
      '<a href="/qr-generator" class="mobile-menu-link">📷 QR &amp; UPI QR Generator</a>'+
      '<a href="/video-trimmer" class="mobile-menu-link">✂️ Video Trimmer</a>'+
      '<a href="/video-to-gif" class="mobile-menu-link">🎞️ Video to GIF</a>'+
      '<a href="/instagram-video-downloader" class="mobile-menu-link">🎬 IG Reels &amp; Video</a>'+
      '<a href="/instagram-audio-downloader" class="mobile-menu-link">🎵 IG Audio / WAV</a>'+
      '<a href="/facebook-video-downloader" class="mobile-menu-link">📘 Facebook Video</a>'+
      '<a href="/twitter-video-downloader" class="mobile-menu-link">𝕏 Twitter / X Video</a>'+
      '<p class="mobile-menu-section">Utilities &amp; Guides</p>'+
      '<a href="/date-calculator" class="mobile-menu-link">📅 Date &amp; Age Calculator</a>'+
      '<a href="/health-calculator" class="mobile-menu-link">❤️ Health Calculator</a>'+
      '<a href="/cgpa-to-percentage" class="mobile-menu-link">🎓 CGPA Calculator</a>'+
      '<a href="/ip-lookup" class="mobile-menu-link">🌐 IP Lookup</a>'+
      '<a href="/keyword-planner" class="mobile-menu-link">🔍 Keyword Planner</a>'+
      '<a href="/8th-pay-commission-tools" class="mobile-menu-link">📘 8th CPC Hub</a>'+
      '<a href="/sitemap" class="mobile-menu-link">🗺️ Browse All Tools &amp; Guides</a>'+
      '</div>';
    document.body.appendChild(panel);
    var close=panel.querySelector('#closeMobileBtn');
    function open(){panel.classList.add('is-open');panel.setAttribute('aria-hidden','false');panel.inert=false;toggle.setAttribute('aria-expanded','true');document.body.classList.add('mobile-menu-open');document.body.style.overflow='hidden';close.focus();}
    function shut(){panel.classList.remove('is-open');panel.setAttribute('aria-hidden','true');panel.inert=true;toggle.setAttribute('aria-expanded','false');document.body.classList.remove('mobile-menu-open');document.body.style.overflow='';}
    toggle.addEventListener('click',open);close.addEventListener('click',shut);
    panel.addEventListener('click',function(e){if(e.target.closest('a')||e.target.closest('[data-open-search]'))shut();});
    document.addEventListener('keydown',function(e){if(e.key==='Escape'&&panel.classList.contains('is-open')){shut();toggle.focus();}});
  }
  document.addEventListener('click',function(e){
    var btn=e.target.closest('.mf-copy-ex-btn');
    if(!btn)return;
    var card=btn.closest('.mf-ex-card');
    var out=card&&card.querySelector('.mf-ex-out');
    if(!out)return;
    var txt=out.textContent.trim();
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(txt).catch(function(){});}
    var orig=btn.textContent;btn.textContent='Copied!';
    setTimeout(function(){btn.textContent=orig;},1600);
  });
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();