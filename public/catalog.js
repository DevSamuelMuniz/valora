export const categories=['Maquiagem','Limpeza facial','Hidratação facial','Hidratação corporal','Acessórios'];
export const products=[
 {id:'batom',name:'Batom cremoso nude rosado',brand:'Ruby Rose',category:'Maquiagem',size:'3,5 g',variant:'Nude rosado',price:2490,image:'batom',tag:'Um toque de cor',description:'Um toque de cor para acompanhar a sua maquiagem de todos os dias. Explore o acabamento, o tom e os detalhes antes de escolher.',finish:'Cremoso'},
 {id:'serum',name:'Sérum facial hidratante',brand:'Nivea',category:'Hidratação facial',size:'30 ml',variant:'Única',price:5990,image:'serum',tag:'Seu ritual diário',description:'Uma opção de hidratação para compor o seu cuidado facial. Veja os detalhes do produto e confirme as indicações da embalagem antes de usar.',finish:'Sérum'},
 {id:'gel-limpeza',name:'Gel de limpeza facial',brand:'Nivea',category:'Limpeza facial',size:'150 ml',variant:'Única',price:3290,image:'limpeza',description:'A etapa de limpeza da sua rotina de skincare. Uma opção para explorar os cuidados com a pele do rosto.',finish:'Gel'},
 {id:'creme',name:'Creme hidratante corporal',brand:'Nivea',category:'Hidratação corporal',size:'200 ml',variant:'Única',price:3490,image:'corporal',description:'Reserve um momento para cuidar da pele do corpo. Conheça esta opção de hidratação e encontre espaço para ela na sua rotina.',finish:'Creme'},
 {id:'pincel',name:'Pincel para pó e blush',brand:'Ruby Rose',category:'Acessórios',size:'1 unidade',variant:'Única',price:2990,image:'pincel',description:'Um acessório para acompanhar a aplicação da sua maquiagem. Explore o formato e os detalhes antes de montar sua seleção.',finish:'Pincel'},
 {id:'hidratante-facial',name:'Creme hidratante facial',brand:'Nivea',category:'Hidratação facial',size:'50 g',variant:'Única',price:3990,image:'facial',description:'A hidratação facial como um momento de cuidado. Consulte a composição e a indicação de uso do fabricante ao escolher seu hidratante.',finish:'Creme'},
 {id:'agua-micelar',name:'Água micelar de limpeza',brand:'Vult',category:'Limpeza facial',size:'200 ml',variant:'Única',price:2890,image:'micelar',description:'Uma opção de limpeza para conhecer e incluir no seu ritual facial, conforme as orientações do fabricante.',finish:'Líquido'},
 {id:'blush',name:'Blush rosado',brand:'Ruby Rose',category:'Maquiagem',size:'5 g',variant:'Rosado',price:2690,image:'blush',description:'Cor para dar o seu toque à maquiagem. Conheça o tom rosado e descubra como ele combina com a sua seleção.',finish:'Pó'}
];
export const findProduct=id=>products.find(p=>p.id===id);
export function priceCart(cart){
 if(!Array.isArray(cart)||cart.length<1||cart.length>20)throw new Error('Selecione entre 1 e 20 itens.');
 const seen=new Set();return cart.map(line=>{const p=findProduct(line.id);if(!p||seen.has(p.id)||!Number.isInteger(line.quantity)||line.quantity<1||line.quantity>10)throw new Error('Produto ou quantidade inválidos.');seen.add(p.id);return {id:p.id,name:p.name,image:p.image,size:p.size,variant:p.variant,quantity:line.quantity,unitPrice:p.price,total:p.price*line.quantity}});
}
export const shippingOptions=[{id:'standard',label:'Entrega padrão',price:1490,days:'5 a 8 dias úteis'},{id:'express',label:'Entrega expressa',price:2490,days:'2 a 4 dias úteis'}];
