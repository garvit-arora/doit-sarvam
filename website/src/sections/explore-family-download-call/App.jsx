import {useEffect,useRef} from 'react';
import illustration from './illustration';
import motion from './motion.json';
import {DOIT_DOWNLOAD_URL, DOIT_STORE_URL} from '../../download.js';
function Garden(){
 const ref=useRef(null);
 useEffect(()=>{
  const nodes=[...ref.current.querySelectorAll('svg [style]')];
  const duration=motion.at(-1).time+100;
  const animations=nodes.map((node,index)=>node.animate([...motion.map(frame=>({transform:frame.transforms[index],offset:frame.time/duration})),{transform:motion[0].transforms[index],offset:1}],{duration,iterations:Infinity,easing:'linear'}));
  return ()=>animations.forEach(a=>a.cancel());
 },[]);
 return <div ref={ref} className="garden" aria-hidden="true" dangerouslySetInnerHTML={{__html:illustration}}/>;
}
export default function App() {
 return (
  <section className="family-callout" aria-labelledby="explore-title">
   <div className="inner">
    <Garden/>
    <div className="content">
     <div className="copy">
      <h1 id="explore-title">Try DOIT Today</h1>
      <p>Tell DOIT what you need, and it gets to work on your Windows PC. Built by Bugg Off for the Sarvam Year End Hackathon.</p>
     </div>
     <div className="download-actions">
      <a className="download" href={DOIT_DOWNLOAD_URL}><span><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{marginRight:'8px',verticalAlign:'-2px'}}><path d="M2 3.5L10.5 2.3V11.5H2V3.5ZM11.5 2.1L22 0.7V11.5H11.5V2.1ZM2 12.5H10.5V21.7L2 20.5V12.5ZM11.5 12.5H22V23.3L11.5 21.9V12.5Z"/></svg>Download <svg width="18" height="15" viewBox="0 0 18 15" fill="none"><path fillRule="evenodd" clipRule="evenodd" d="M9.94417 0.373474L17.2534 7.49997L9.94417 14.6265L8.7225 13.3735L13.8492 8.37497H0L0 6.62497L13.8492 6.62497L8.7225 1.62647L9.94417 0.373474Z" fill="currentColor"/></svg></span></a>
      <a className="download" href={DOIT_STORE_URL}><span>Microsoft Store</span></a>
     </div>
    </div>
   </div>
  </section>
 );
}
