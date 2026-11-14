let secret;
module.exports={set(value){secret=value;},resolve(ref){return ref==='WORKBENCH_MODEL_KEY'&&secret?{value:secret}:undefined;},clear(){secret=undefined;}};
