import {useEffect,useRef,useState} from 'react';
import art from './source-art.json';
import platform from './platform.html?raw';
import './source-colors.css';
import './platform.css';
import {DOIT_DOWNLOAD_URL, DOIT_STORE_URL} from '../../download.js';
import Logo from '../../Logo.jsx';

const FEATURES = [
  ['Control Windows', '#features'],
  ['Speak, capture, execute', '#send-receive-swap'],
  ['Control every app', '#desktop-control'],
  ['Pause on interrupt', '#watch-wallets'],
  ['Visible desktop actions', '#wallet-activity'],
  ['Guardrails', '#security'],
  ['Effortless setup', '#onboarding'],
  ['Speed that matters', '#details'],
  ['Protect your desktop', '#protect'],
  ['Queue multiple tasks', '#queue'],
  ['Zero API key setup', '#api-keys'],
  ['FAQ', '#faq']
];

function Artwork(){const ref=useRef();useEffect(()=>{const animations=[...ref.current.querySelectorAll('g[class*=GroupContainer]')].map((g,i)=>{g.style.transformBox='fill-box';g.style.transformOrigin='center';return g.animate([{transform:'translateY(-1.5px) rotate(-.8deg)'},{transform:'translateY(2px) rotate(1deg)'},{transform:'translateY(-1.5px) rotate(-.8deg)'}],{duration:3200+(i%7)*230,delay:-i*137,iterations:Infinity,easing:'ease-in-out'})});return()=>animations.forEach(a=>a.cancel())},[]);return <div className="art" ref={ref} aria-hidden="true" dangerouslySetInnerHTML={{__html:art.svg}}/>}

export default function App(){
  const [modal,setModal]=useState(null),[menu,setMenu]=useState(null),[mobileOpen,setMobileOpen]=useState(false);
  useEffect(()=>{function key(e){if(e.key==='Escape'){setModal(null);setMenu(null);setMobileOpen(false)}}window.addEventListener('keydown',key);document.body.style.overflow=modal||mobileOpen?'hidden':'';return()=>{window.removeEventListener('keydown',key);document.body.style.overflow=''}},[modal,mobileOpen]);
  function closeMobile(){setMobileOpen(false)}
  return <>
    <div id="section-root">
      <header>
        <a className="logo" href="/" aria-label="DOIT"><Logo/></a>
        <nav>
          <div className="navitems">
            <div className="navitem" onMouseEnter={()=>setMenu('Features')} onMouseLeave={()=>setMenu(null)}>
              <a href="#features" data-scroll-to="#features" onFocus={()=>setMenu('Features')} aria-expanded={menu==='Features'} aria-haspopup="true">Features<span className="chevron"/></a>
              <div className={'dropdown features'+(menu==='Features'?' open':'')}>
                {FEATURES.map(([label,href])=><a key={href} href={href} data-scroll-to={href} onClick={()=>setMenu(null)}>{label}</a>)}
              </div>
            </div>
            <a href="https://www.sarvam.ai" target="_blank" rel="noopener noreferrer">Resources</a>
          </div>
          <div className="nav-actions">
            <a className="small dark" href={DOIT_DOWNLOAD_URL}>Download</a>
            <a className="small light nav-store" href={DOIT_STORE_URL}>Microsoft Store</a>
            <button className={'menu-toggle'+(mobileOpen?' open':'')} type="button" aria-label={mobileOpen?'Close menu':'Open menu'} aria-expanded={mobileOpen} onClick={()=>setMobileOpen(v=>!v)}>
              <span/><span/><span/>
            </button>
          </div>
        </nav>
      </header>
      {mobileOpen&&<div className="mobile-nav" role="dialog" aria-label="Site menu">
        <p>Features</p>
        {FEATURES.map(([label,href])=><a key={href} href={href} data-scroll-to={href} onClick={closeMobile}>{label}</a>)}
        <a className="mobile-resource" href="https://www.sarvam.ai" target="_blank" rel="noopener noreferrer" onClick={closeMobile}>Resources</a>
        <a href={DOIT_STORE_URL} onClick={closeMobile}>Microsoft Store</a>
      </div>}
      <section id="join">
        <Artwork/>
        <div className="hero-copy">
          <h1><span>Talk</span> <span>to</span> <span>your</span><br/><span>Windows</span> <span>PC.</span></h1>
          <p>Speak in English, Hindi, or Hinglish.<br/>DOIT listens, then does the work on your screen.</p>
          <div className="hero-actions">
            <a className="pill dark" href={DOIT_DOWNLOAD_URL}><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2 3.5L10.5 2.3V11.5H2V3.5ZM11.5 2.1L22 0.7V11.5H11.5V2.1ZM2 12.5H10.5V21.7L2 20.5V12.5ZM11.5 12.5H22V23.3L11.5 21.9V12.5Z"/></svg>Download</a>
            <a className="pill light" href={DOIT_STORE_URL}>Microsoft Store</a>
          </div>
        </div>
      </section>
    </div>
    {modal&&<div className={'overlay '+modal} onClick={()=>setModal(null)}><div className={modal==='platform'?'platform-dialog':'video-dialog'} role="dialog" aria-modal="true" aria-label={modal==='platform'?'Get DOIT for Windows':'Family video'} onClick={e=>e.stopPropagation()}>{modal==='platform'?<><div className="modal-title">Get DOIT for Windows<button aria-label="Close overlay" onClick={()=>setModal(null)}>×</button></div><div dangerouslySetInnerHTML={{__html:platform.replace('href="/download"',`href="${DOIT_DOWNLOAD_URL}"`)}}/></>:<><video src="https://assets.21st.dev/42nd/studio/97d0af6f0e8427b0b6429d3f77c431150aa266e7c35b90cd4035c6f004251a46/assets/promo-wallet.mp4" autoPlay playsInline controls/><button className="video-close" aria-label="Close video" onClick={()=>setModal(null)}>×</button></>}</div></div>}
  </>;
}
