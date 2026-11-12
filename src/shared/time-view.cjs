const defaults=()=>({version:1,todoType:'normal',sortBy:'priority',gridMode:'halfhour'});
function validate(value) {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==4
    ||Object.keys(value).some(key=>!Object.hasOwn(defaults(),key))||value.version!==1
    ||!['normal','routine','undated'].includes(value.todoType)
    ||!['priority','urgency','importance'].includes(value.sortBy)
    ||!['halfhour','period'].includes(value.gridMode))throw Error('Invalid time view');
  return {...value};
}
module.exports={defaults,validate};
