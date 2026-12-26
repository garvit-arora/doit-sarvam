import {useState} from 'react';
const questions = ['Is DOIT safe?', 'Do I need to enter an API key?', 'Which languages and models work?'];
const answers = [
<>Yes. Nothing is captured or transmitted before you grant microphone and screen consent. Password/OTP typing is blocked, sending or destructive actions require approval, and pressing Ctrl+Shift+X stops everything and releases held keys immediately.</>,
<>No. End users never need to paste an API key or buy credits. DOIT routes requests through Genome Labs’ managed gateway (apps/gateway/server.ts) with rate limits and usage quotas — raw master keys are never embedded in the app.</>,
<>DOIT supports English, Hindi, and Hinglish voice via Sarvam saaras:v4 (248 ms), fast reasoning via sarvam-105b-conversations (165 ms), voice output via bulbul:v3, and pluggable visual grounding via Azure OpenAI (gpt-6.2-sol), Gemini (gemini-3.5-flash-lite), or Claude.</>
];
export default function App(){
 const [open,setOpen]=useState(null);
 const toggle=i=>setOpen(v=>v===i?null:i);
 return <main className="demo-root"><div className="inner"><section className="faq" id="faq" aria-labelledby="faq-title"><h1 id="faq-title">Frequently Asked Questions</h1><div className="right"><div className="accordion">{questions.map((q,i)=><div className={`item ${open===i?'open':''}`} key={q}><button className="toggle" aria-label={q} aria-expanded={open===i} aria-controls={`answer-${i}`} onClick={()=>toggle(i)}><span className="horizontal"/><span className="vertical"/></button><div className="content"><h4 onClick={()=>toggle(i)}>{q}</h4><div id={`answer-${i}`} className="answer-collapse" inert={open!==i?true:undefined}><div className="answer"><p>{answers[i]}</p></div></div></div></div>)}</div><a className="more" href="https://github.com/garvit-arora/doit-sarvam"><span>Read Documentation <svg width="18" height="15" viewBox="0 0 18 15" fill="none"><path fillRule="evenodd" clipRule="evenodd" d="M9.94417 0.373474L17.2534 7.49997L9.94417 14.6265L8.7225 13.3735L13.8492 8.37497H0L0 6.62497L13.8492 6.62497L8.7225 1.62647L9.94417 0.373474Z" fill="currentColor"/></svg></span></a></div></section></div></main>
}
