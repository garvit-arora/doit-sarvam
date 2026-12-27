import {useState} from 'react';
const questions = ['Is DOIT safe?', 'Do I need to enter an API key?', 'Which languages and models work?'];
const answers = [
<>Yes. DOIT only uses your microphone and screen after you allow it. It will not type passwords or one time codes. If it is about to send a message or do something hard to undo, it asks you first. Press Ctrl+Shift+X anytime to stop everything.</>,
<>No. Download DOIT and start using it. You do not need to paste a key or buy credits. Bugg Off keeps those private keys on its own server, not inside the app.</>,
<>You can talk to DOIT in English, Hindi, or Hinglish. It listens, thinks, and speaks back. It can also look at your screen so it knows what you are working on.</>
];
export default function App(){
 const [open,setOpen]=useState(null);
 const toggle=i=>setOpen(v=>v===i?null:i);
 return <main className="demo-root"><div className="inner"><section className="faq" id="faq" aria-labelledby="faq-title"><h1 id="faq-title">Frequently Asked Questions</h1><div className="right"><div className="accordion">{questions.map((q,i)=><div className={`item ${open===i?'open':''}`} key={q}><button className="toggle" aria-label={q} aria-expanded={open===i} aria-controls={`answer-${i}`} onClick={()=>toggle(i)}><span className="horizontal"/><span className="vertical"/></button><div className="content"><h4 onClick={()=>toggle(i)}>{q}</h4><div id={`answer-${i}`} className="answer-collapse" inert={open!==i?true:undefined}><div className="answer"><p>{answers[i]}</p></div></div></div></div>)}</div><a className="more" href="https://github.com/garvit-arora/doit-sarvam"><span>Read Documentation <svg width="18" height="15" viewBox="0 0 18 15" fill="none"><path fillRule="evenodd" clipRule="evenodd" d="M9.94417 0.373474L17.2534 7.49997L9.94417 14.6265L8.7225 13.3735L13.8492 8.37497H0L0 6.62497L13.8492 6.62497L8.7225 1.62647L9.94417 0.373474Z" fill="currentColor"/></svg></span></a></div></section></div></main>
}
