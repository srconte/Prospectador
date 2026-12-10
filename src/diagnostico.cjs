// Diagnóstico rápido: docker exec prospectador node src/diagnostico.cjs
const D=require('better-sqlite3');const d=new D(process.argv[2]||'/app/data/crm.db',{readonly:true});
const g=(k)=>{const r=d.prepare('select value from settings where key=?').get(k);return r?JSON.parse(r.value):'(padrao)'};
console.log('--- CONFIG ---');
console.log('WA_MODE=',process.env.WA_MODE,'| chave IA:',process.env.ANTHROPIC_API_KEY?'sim':'NAO','| hora no servidor:',new Date().toLocaleString('pt-BR'));
for(const k of ['prospeccao_ativa','limite_diario','hora_inicio','hora_fim','dias_envio','numero_dono'])console.log(k,'=',JSON.stringify(g(k)));
console.log('--- LEADS POR STATUS ---');console.table(d.prepare('select status,count(*) n from leads group by status').all());
console.log('--- MOTIVOS DE INVALIDO ---');console.table(d.prepare("select invalid_reason,count(*) n from leads where status in ('invalido','perdido') group by invalid_reason").all());
console.log('--- ULTIMAS ATIVIDADES ---');for(const a of d.prepare('select created_at,text from activity order by id desc limit 15').all())console.log(a.created_at,a.text.slice(0,150));
