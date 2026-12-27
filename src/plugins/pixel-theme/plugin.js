DKDSPlugins.define({"id":"com.dkds.theme.pixel","name":"Pixel","version":"1.0.0","apiVersion":"1.19.0","entry":"plugin.js","pluginType":"theme","requiresCore":["ui.theme"],"description":"奶油白底、粉色按键与薄荷色树列表的浅色像素主题。","scripts":["plugin.js"],"enabled":true,"order":34,"capabilities":["ui.theme"]}, async ctx => {
  // Palette roles, not page selectors. The scientific series and scales stay native.
  const ink='#30263E',soft='#57475B',edge='#715466',key='#FF96D1',paper='#FFFAED',
    cream='#FFE7A2',lilac='#DBCCF3',mint='#CBE8BB',aqua='#ABE5E2',selected='#FFA7CD',
    press='#ED83AF',focus='#136078',shadow='#806575',disabled='#EFE1ED';
  const roleColors={
    chrome:[cream,edge,ink,2],sidebar:['#EEF5DF','#819572',ink,2],
    surface:[paper,'#9F8F89',ink,2],elevated:['#FFF3DC','#A48876',ink,3],
    popover:['#FFF4DA',edge,ink,3],control:['#F9EDC9',edge,ink,null],
    floating:['#D9D5EF','#756884',ink,3]
  };
  const componentColors={
    tab:[lilac,'#796789',ink,2,['selected','active','quiet']],
    toolbarAction:[key,edge,ink,3,['primary','secondary','selected','active','quiet','destructive']],
    toolbarGroup:['#D5EEE7','#77958B',ink,2,['quiet']],
    panelHeader:['#FFDF97','#967C58',ink,2,['active','quiet']],
    inspectorHeader:['#E8DDF6','#8A7596',ink,2,['active','quiet']],
    menuItem:['#D8EFEB','#73948E',ink,2,['selected','active','quiet','destructive']],
    chip:[cream,'#887343',ink,3,['selected','active','quiet','info','success','warning','danger']],
    statusBar:['#FCEDD5','#A49178',ink,0,['quiet']],
    floatingChrome:['#D5ECEE','#769397',ink,2,['active','quiet']],
    field:['#FFFDF7','#897483',ink,2,['active','quiet']],
    treeRow:[mint,'#759366',ink,2,['active','selected','quiet']]
  };
  const variantColors={
    selected:[selected,'#944268',ink],active:[press,'#8A3456',ink],
    quiet:[cream,'#8A7049',ink],primary:[key,edge,ink],secondary:[lilac,'#766484',ink],
    destructive:['#FFC8BD','#A15050','#552B36'],info:[aqua,'#448180','#233F4B'],
    success:[mint,'#537948','#28422A'],warning:[cream,'#8A7049','#493A23'],
    danger:['#FFC8BD','#A15050','#552B36']
  };
  const quietSurface={
    toolbarGroup:'#E3EFE7',panelHeader:'#FFF0CE',inspectorHeader:'#EEE5F7',
    menuItem:'#E6F3E9',statusBar:'#FCEDD5',floatingChrome:'#E0EBEF',field:'#FFF9E8',treeRow:'#EBE0F7'
  };
  const roles={},components={};
  const withTree=ctx.ui.theme.supports?.('contract.appearance.components.treeRow')===true;
  const withDepth=ctx.ui.theme.supports?.('contract.appearance.role-depth')===true;
  for(const [id,[surface,border,text,radius]] of Object.entries(roleColors)){
    roles[id]={surface,border,text};
    if(withDepth && radius!==null){
      const lifted=['elevated','popover','floating'].includes(id);
      Object.assign(roles[id],{radius,shadow:lifted?'2px 2px 0 '+shadow:'none'});
    }
  }
  for(const [id,[surface,border,text,radius,names]] of Object.entries(componentColors)){
    if(id==='treeRow'&&!withTree)continue;
    const keycap=['toolbarAction','tab','chip'].includes(id);
    const base={surface,surfaceHover:aqua,surfaceActive:press,surfaceSelected:selected,
      text,textSoft:soft,textActive:ink,textSelected:ink,
      border,borderHover:focus,borderActive:'#944268',indicator:border,radius,
      shadow:keycap?'1px 2px 0 '+shadow:'none',
      shadowHover:keycap?'1px 2px 0 #568786':'inset 0 -1px 0 #568786',
      shadowActive:'inset 0 2px 0 #AF597D',shadowSelected:'inset 0 -2px 0 #B14C79'
    };
    const variants={};
    for(const name of names){
      const [fill,outline,fg]=variantColors[name];
      variants[name]={...base,surface:name==='quiet'?(quietSurface[id]||fill):fill,border:outline,text:fg,
        indicator:outline,shadow:name==='active'?base.shadowActive:name==='selected'?base.shadowSelected:base.shadow};
    }
    components[id]={...base,variants};
  }
  const profile=ctx.ui.theme.register('default',{
    label:'Pixel',metadata:{family:'pixel',contract:'3.10.0'},
    recipes:{chrome:'clear',sidebar:'clear',surface:'clear',elevated:'clear',popover:'clear',control:'clear',floating:'clear'},
    modes:{
      light:{
        tokens:{
          canvas:'#F9F2E1',surface:paper,surfaceSoft:'#F2EBD8',surfaceHover:aqua,surfaceElevated:'#FFF4DC',
          surfaceSidebar:'#EEF5DF',controlBg:'#FFEBC1',controlHover:aqua,
          divider:'#AA9393',dividerHover:focus,controlBorder:edge,controlBorderHover:focus,
          scrollbar:'#AB93A2',scrollbarHover:'#75566C',text:ink,textSoft:soft,muted:'#665761',
          accent:'#963D68',accentHover:'#762D56',accentSoft:'#FFD7E6',accentAlt:'#446E82',
          accentAltHover:'#36596F',accentAltSoft:'#D5ECEE',focus,
          success:'#496D3D',successSoft:mint,warning:'#79592D',warningSoft:cream,
          danger:'#94394D',dangerSoft:'#FFC8BD',info:'#326970',infoSoft:aqua,
          selectionSurface:selected,selectionText:ink,selectionBorder:'#944268',activeSurface:press,activeText:ink,
          disabledSurface:disabled,disabledText:'#736176',
          shadow1:'1px 2px 0 #806575',shadow2:'2px 2px 0 #806575',shadowFloat:'3px 3px 0 #806575',
          radius:2,radiusLg:3
        },
        appearance:{roles,components},
        material:{materialBlur:0,materialBlurStrong:0,materialSaturation:1,materialTintOpacity:1,materialNoiseOpacity:0,
          specularHighlight:'transparent',innerHighlight:'transparent',glassEdge:'transparent'},
        motion:{motionFast:0,motionNormal:0,motionSlow:0,easeStandard:'linear',easeEmphasized:'linear',hoverLift:0,pressScale:1},
        effects:{headerGradientStart:'transparent',headerGradientEnd:'transparent',accentGlow:'transparent',edgeGlow:'transparent',
          ambientTint:'transparent',glowIntensity:0,glowRadius:0,gradientDirection:'horizontal'}
      },
      // This is an intentionally light theme; never apply its light paint in dark mode.
      dark:{}
    }
  });
  let lease=null;
  return {
    prepareMainHotUpdate(owner){
      if(lease||owner?.pluginId!==ctx.manifest.id||owner?.version!==ctx.manifest.version)return {ready:false};
      const ticket=lease={};
      return {ready:true,owner,release(){if(lease!==ticket)return false;lease=null;return true;}};
    },
    deactivate(){profile?.dispose?.();}
  };
});
