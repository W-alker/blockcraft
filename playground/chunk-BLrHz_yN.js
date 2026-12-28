import{t}from"./chunk-DLhjeWK3.js";import{r as a}from"./chunk-CaWEDjTk.js";import{d as m}from"./chunk-C5VsFIyi.js";import{i as P,l as dt}from"./chunk-DKflqh-D.js";import"./chunk-C_TZtnFX.js";import{H as er,I as Zo,M as Xo,P as Yo,T as To,d as Ko,h as No,k as Vo,q as jo,t as $o}from"./chunk-C8HYaOJx.js";import{L as ct,g as Oc,i as Ec,tt as ze,v as Ot}from"./chunk-Dp9G8DtF.js";import"./chunk-C9wPkw8J.js";import"./chunk-SwNh-eDw.js";var Q=To.pie;var D={sections:/* @__PURE__ */ new Map,showData:!1,config:Q};var f=D.sections;var y=D.showData;var ne=structuredClone(Q);var se=Ot(()=>structuredClone(ne),`getConfig`);var ce=Ot(()=>{f=/* @__PURE__ */ new Map,y=D.showData,$o()},`clear`);var de=Ot(({label:e,value:a})=>{if(a<0)throw new Error(`"${e}" has invalid value: ${a}. Negative values are not allowed in pie charts. All slice values must be >= 0.`);f.has(e)||(f.set(e,a),ct.debug(`added new section: ${e}, with value: ${a}`))},`addSection`);var pe=Ot(()=>f,`getSections`);var ge=Ot(e=>{y=e},`setShowData`);var fe=Ot(()=>y,`getShowData`);var X={getConfig:se,clear:ce,setDiagramTitle:Ko,getDiagramTitle:Zo,setAccTitle:jo,getAccTitle:Vo,setAccDescription:Yo,getAccDescription:Xo,addSection:de,getSections:pe,setShowData:ge,getShowData:fe};var ue=Ot((e,a)=>{t(e,a),a.setShowData(e.showData),e.sections.map(a.addSection)},`populateDb`);var me={parse:Ot(async e=>{let a=await m(`pie`,e);ct.debug(a),ue(a,X)},`parse`)};var ve=Ot(e=>`
  .pieCircle{
    stroke: ${e.pieStrokeColor};
    stroke-width : ${e.pieStrokeWidth};
    opacity : ${e.pieOpacity};
  }
  .pieOuterCircle{
    stroke: ${e.pieOuterStrokeColor};
    stroke-width: ${e.pieOuterStrokeWidth};
    fill: none;
  }
  .pieTitleText {
    text-anchor: middle;
    font-size: ${e.pieTitleTextSize};
    fill: ${e.pieTitleTextColor};
    font-family: ${e.fontFamily};
  }
  .slice {
    font-family: ${e.fontFamily};
    fill: ${e.pieSectionTextColor};
    font-size:${e.pieSectionTextSize};
    // fill: white;
  }
  .legend text {
    fill: ${e.pieLegendTextColor};
    font-family: ${e.fontFamily};
    font-size: ${e.pieLegendTextSize};
  }
`,`getStyles`);var Se=Ot(e=>{let a=[...e.values()].reduce((r,l)=>r+l,0),$=[...e.entries()].map(([r,l])=>({label:r,value:l})).filter(r=>r.value/a*100>=1).sort((r,l)=>l.value-r.value);return Ec().value(r=>r.value)($)},`createPieArcs`);var Ee={parser:me,db:X,renderer:{draw:Ot((e,a$1,$,T)=>{ct.debug(`rendering pie chart
`+e);let r=T.db,l=er(),A=dt(r.getConfig(),l.pie),b=40,n=18,s=450,u=s,m=a(a$1),c=m.append(`g`);c.attr(`transform`,`translate(225,225)`);let{themeVariables:i}=l,[E]=P(i.pieOuterStrokeWidth);E??=2;let _=A.textPosition,p=Math.min(u,s)/2-b,Y=Oc().innerRadius(0).outerRadius(p),ee=Oc().innerRadius(p*_).outerRadius(p*_);c.append(`circle`).attr(`cx`,0).attr(`cy`,0).attr(`r`,p+E/2).attr(`class`,`pieOuterCircle`);let h=r.getSections(),te=Se(h),ae=[i.pie1,i.pie2,i.pie3,i.pie4,i.pie5,i.pie6,i.pie7,i.pie8,i.pie9,i.pie10,i.pie11,i.pie12],v=0;h.forEach(t=>{v+=t});let k=te.filter(t=>(t.data.value/v*100).toFixed(0)!==`0`),S=ze(ae);c.selectAll(`mySlices`).data(k).enter().append(`path`).attr(`d`,Y).attr(`fill`,t=>S(t.data.label)).attr(`class`,`pieCircle`),c.selectAll(`mySlices`).data(k).enter().append(`text`).text(t=>(t.data.value/v*100).toFixed(0)+`%`).attr(`transform`,t=>`translate(`+ee.centroid(t)+`)`).style(`text-anchor`,`middle`).attr(`class`,`slice`),c.append(`text`).text(r.getDiagramTitle()).attr(`x`,0).attr(`y`,-200).attr(`class`,`pieTitleText`);let z=[...h.entries()].map(([t,w])=>({label:t,value:w})),x=c.selectAll(`.legend`).data(z).enter().append(`g`).attr(`class`,`legend`).attr(`transform`,(t,w)=>{let G=22,ie=G*z.length/2;return`translate(216,`+(w*G-ie)+`)`});x.append(`rect`).attr(`width`,n).attr(`height`,n).style(`fill`,t=>S(t.label)).style(`stroke`,t=>S(t.label)),x.append(`text`).attr(`x`,22).attr(`y`,14).text(t=>r.getShowData()?`${t.label} [${t.value}]`:t.label);let F=512+Math.max(...x.selectAll(`text`).nodes().map(t=>t?.getBoundingClientRect().width??0));m.attr(`viewBox`,`0 0 ${F} ${s}`),No(m,s,F,A.useMaxWidth)},`draw`)},styles:ve};export{Ee as diagram};