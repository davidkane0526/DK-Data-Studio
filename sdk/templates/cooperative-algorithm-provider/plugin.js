(() => {
  DKDSPlugins.define({
  "id": "com.example.cooperative-algorithm-provider",
  "name": "SDK Cooperative Algorithm",
  "version": "1.0.0",
  "apiVersion": "1.19.0",
  "entry": "plugin.js",
  "scripts": [
    "plugin.js"
  ],
  "enabled": true,
  "description": "Stateless versioned algorithm with idle hot update.",
  "requiresCore": [
    "analysis.algorithms"
  ],
  "algorithmProvider": true,
  "algorithmCategories": [
    "example-transform"
  ],
  "algorithmProvides": [
    {
      "category": "example-transform",
      "id": "example.cooperative-scale-y",
      "version": "1.0.0",
      "title": "Scale Y"
    }
  ],
  "pluginType": "algorithm",
  "capabilities": [
    "analysis.algorithm.cooperative-hot-update"
  ]
}, ctx => {
    ctx.analysis.algorithms.register('example.cooperative-scale-y',{
      version:'1.0.0',category:'example-transform',title:'Scale Y',default:true,
      run(input,{parameters={}}={}){
        const factor=Number(parameters.factor??1);
        return {...input,y:(input?.y||[]).map(value=>Number(value)*factor)};
      }
    });
  });
})();
