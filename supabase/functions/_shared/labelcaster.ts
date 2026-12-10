export const LABELCASTER_HEADERS = [
  'label','report_date','sales_start_date','sales_end_date','UPC','release_title','release_artist','ISRC',
  'track_title','track_artist','channel','configuration','type','country_code','units','net_royalty_revenue',
  'labelcaster_commission','total_royalty_revenue','your_split','revenue_entry_id'
];

const MONEY_SCALE = 24;
const DECIMAL = /^-?\d+(?:\.\d+)?$/;

export function parseCsv(text:string):string[][]{
  const rows:string[][]=[];let row:string[]=[],cell='',quoted=false;
  const input=text.replace(/^\uFEFF/,'');
  for(let i=0;i<input.length;i++){
    const char=input[i];
    if(quoted){
      if(char==='"'&&input[i+1]==='"'){cell+='"';i++;}
      else if(char==='"')quoted=false;
      else cell+=char;
    }else if(char==='"')quoted=true;
    else if(char===','){row.push(cell);cell='';}
    else if(char==='\n'){row.push(cell.replace(/\r$/,''));rows.push(row);row=[];cell='';}
    else cell+=char;
  }
  if(quoted)throw new Error('The CSV has an unclosed quoted value.');
  if(cell||row.length){row.push(cell.replace(/\r$/,''));rows.push(row);}
  return rows.filter((value,index)=>index===0||value.some(cell=>cell.trim()!==''));
}

export function decimalToScaled(value:string,scale=MONEY_SCALE):bigint{
  const clean=String(value??'').trim()||'0';
  if(!DECIMAL.test(clean))throw new Error(`Invalid decimal value: ${clean.slice(0,40)}`);
  const negative=clean.startsWith('-'),unsigned=negative?clean.slice(1):clean;
  const [whole,fraction='']=unsigned.split('.');
  const normalized=(whole+(fraction+'0'.repeat(scale)).slice(0,scale)).replace(/^0+(?=\d)/,'');
  const result=BigInt(normalized||'0');return negative?-result:result;
}

export function scaledToDecimal(value:bigint,scale=MONEY_SCALE):string{
  const negative=value<0n,absolute=(negative?-value:value).toString().padStart(scale+1,'0');
  const whole=absolute.slice(0,-scale),fraction=absolute.slice(-scale).replace(/0+$/,'');
  return `${negative?'-':''}${whole}${fraction?'.'+fraction:''}`;
}

export function normalizeIsrc(value:string):string{return String(value||'').toUpperCase().replace(/[^A-Z0-9]/g,'');}
export function normalizeText(value:string):string{return String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,'');}

export type LabelcasterRow={rowNumber:number;values:Record<string,string>};
export type LabelcasterParse={
  header:string[];rows:LabelcasterRow[];totals:{units:string;gross:string;commission:string;net:string;artistSplit:string;calculatedNet:string;difference:string};
  reportStart:string;reportEnd:string;uniqueTransactions:number;duplicateTransactions:string[];
};

export function parseLabelcaster(text:string):LabelcasterParse{
  if(new TextEncoder().encode(text).length>5_000_000)throw new Error('The CSV exceeds the 5 MB upload limit.');
  const parsed=parseCsv(text);if(parsed.length<2)throw new Error('The CSV does not contain royalty transactions.');
  const header=parsed.shift()!.map(value=>value.trim());
  const missing=LABELCASTER_HEADERS.filter(name=>!header.includes(name));
  if(missing.length)throw new Error(`Missing Labelcaster columns: ${missing.join(', ')}`);
  const index=Object.fromEntries(header.map((name,position)=>[name,position]));
  const rows:LabelcasterRow[]=[],seen=new Set<string>(),duplicates=new Set<string>();
  let units=0n,gross=0n,commission=0n,net=0n,artistSplit=0n,reportStart='',reportEnd='';
  for(let position=0;position<parsed.length;position++){
    const source=parsed[position],values:Record<string,string>={};
    for(const name of header)values[name]=String(source[index[name]]??'').trim();
    const transaction=values.revenue_entry_id;
    if(!transaction)throw new Error(`Row ${position+2} is missing revenue_entry_id.`);
    if(seen.has(transaction))duplicates.add(transaction);else seen.add(transaction);
    for(const field of ['report_date','sales_start_date','sales_end_date'])if(values[field]&&!/^\d{4}-\d{2}-\d{2}$/.test(values[field]))throw new Error(`Row ${position+2} has an invalid ${field}.`);
    units+=decimalToScaled(values.units,12);gross+=decimalToScaled(values.net_royalty_revenue);commission+=decimalToScaled(values.labelcaster_commission);net+=decimalToScaled(values.total_royalty_revenue);artistSplit+=decimalToScaled(values.your_split);
    if(!reportStart||values.sales_start_date<reportStart)reportStart=values.sales_start_date;
    if(!reportEnd||values.sales_end_date>reportEnd)reportEnd=values.sales_end_date;
    rows.push({rowNumber:position+2,values});
  }
  const calculatedNet=gross-commission,difference=calculatedNet-net;
  return {header,rows,reportStart,reportEnd,uniqueTransactions:seen.size,duplicateTransactions:[...duplicates],totals:{
    units:scaledToDecimal(units,12),gross:scaledToDecimal(gross),commission:scaledToDecimal(commission),net:scaledToDecimal(net),artistSplit:scaledToDecimal(artistSplit),calculatedNet:scaledToDecimal(calculatedNet),difference:scaledToDecimal(difference)
  }};
}

