import { PDFDocument, StandardFonts, rgb } from 'npm:pdf-lib@1.17.1';
export async function paperworkPdf(packet: any) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const snapshot = JSON.stringify(packet,null,2);
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(snapshot)))).map(b=>b.toString(16).padStart(2,'0')).join('');
  pdf.setTitle('ODIIN signed release paperwork - ' + packet.release.title);
  pdf.setSubject('Stored electronic acceptance and release paperwork snapshot');
  await pdf.attach(new TextEncoder().encode(snapshot),'signed-release-paperwork.json',{mimeType:'application/json',description:'Original Unicode release paperwork snapshot'});
  let page: any, y = 0, count = 0;
  const fresh = () => { page=pdf.addPage([612,792]);y=742;count++;page.drawText('ODIIN DISTRO | SIGNED RELEASE PAPERWORK',{x:44,y,size:14,font:bold,color:rgb(.13,.12,.35)});y-=32;page.drawText('Page '+count,{x:44,y:26,size:9,font}); };
  const write = (text: string, strong = false) => {
    const plain = String(text).replace(/[^\x20-\x7e\n]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
    for(const line of plain.split('\n')) {
      let rest=line;
      do {
        if(!page||y<55)fresh();
        let take=Math.min(rest.length,90);
        while(take>1&&font.widthOfTextAtSize(rest.slice(0,take),10)>520)take--;
        page.drawText(rest.slice(0,take),{x:44,y,size:10,font:strong?bold:font});y-=15;rest=rest.slice(take);
      } while(rest.length);
    }
    y-=5;
  };
  write(packet.agreement.terms_snapshot?.agreement_title || 'ODIIN Distribution Agreement',true);
  write('Release: '+packet.release.title+' | Artist: '+packet.release.primary_artist);
  write('Agreement ID: '+packet.agreement.id+' | Version: '+packet.agreement.version);
  write('Artist electronic signature: '+packet.agreement.signature_name,true);
  write('Signature date: '+packet.agreement.signature_date+' | Acceptance recorded: '+packet.agreement.accepted_at);
  write('PDF archived: '+packet.archived_at+' | Acceptance source: '+packet.acceptance_source);
  write('SIGNED TERMS SNAPSHOT',true);
  for(const [key,value] of Object.entries(packet.agreement.terms_snapshot||{}))write(key.replaceAll('_',' ')+': '+String(value).replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&'));
  write('Distribution fee: '+packet.agreement.distribution_fee_percent+'% | Publishing administration fee: '+packet.agreement.publishing_admin_fee_percent+'%');
  write('ARTIST FORM INFORMATION',true);
  for(const [key,value] of Object.entries(packet.agreement.client_details||{}))write(key.replaceAll('_',' ')+': '+String(value));
  write('RELEASE AND PAPERWORK SNAPSHOT',true);
  write(JSON.stringify({release:packet.release,tracks:packet.tracks,splits:packet.splits,assets:packet.assets},null,2));
  write('Snapshot SHA-256: '+hash);
  write('The attached JSON preserves all original characters. This PDF records the stored acceptance; it does not substitute a new signature or amend the agreement.');
  return pdf.save();
}
