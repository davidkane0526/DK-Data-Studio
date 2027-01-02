DKDSPlugins.define({"id":"com.dkds.theme.pixel","name":"Pixel","version":"1.1.0","apiVersion":"1.19.0","entry":"plugin.js","pluginType":"theme","requiresCore":["ui.theme"],"description":"双模式像素主题：浅色奶油白、深色暮紫，配粉色按键与薄荷点缀。","scripts":["plugin.js"],"enabled":true,"order":34,"capabilities":["ui.theme"]}, async ctx => {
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
  const flatFinish={
    material:{materialBlur:0,materialBlurStrong:0,materialSaturation:1,materialTintOpacity:1,materialNoiseOpacity:0,
      specularHighlight:'transparent',innerHighlight:'transparent',glassEdge:'transparent'},
    motion:{motionFast:0,motionNormal:0,motionSlow:0,easeStandard:'linear',easeEmphasized:'linear',hoverLift:0,pressScale:1},
    effects:{headerGradientStart:'transparent',headerGradientEnd:'transparent',accentGlow:'transparent',edgeGlow:'transparent',
      ambientTint:'transparent',glowIntensity:0,glowRadius:0,gradientDirection:'horizontal'}
  };

  // Ink and mint are reserved for small surfaces. Large panes remain low-chroma charcoal
  // so a long instrument session is legible without the candy-bright diagnostic palette.
  function nightMode(){
    const ink='#F1EBF4',softInk='#C5B9CE',darkInk='#281C29',
      canvas='#181720',paper='#22212E',rack='#2A2735',rail='#1D2628',line='#776D82',
      berry='#F3A3CA',darkPink='#62354E',roseInk='#FFDAEB',mintInk='#B8E4D9',focus='#99DBCD',shade='#100E17';
    const keyShadow='1px 2px 0 '+shade,pressed='inset 0 2px 0 #271B2B',selected='inset 0 -2px 0 #BC739A';
    const tokens={
      canvas,surface:paper,surfaceSoft:'#292732',surfaceHover:'#333441',surfaceElevated:'#302D3D',surfaceSidebar:rail,
      controlBg:'#302D3B',controlHover:'#3D3A48',divider:'#544C5F',dividerHover:'#B09BAC',
      controlBorder:line,controlBorderHover:focus,scrollbar:'#606070',scrollbarHover:'#A79DB1',
      text:ink,textSoft:softInk,muted:'#B5AABB',accent:berry,accentHover:'#FFBDDA',accentSoft:'#462B3C',
      accentAlt:'#A8CFCB',accentAltHover:mintInk,accentAltSoft:'#293E40',focus,
      success:'#B4D7AB',successSoft:'#2A3A32',warning:'#E9CD94',warningSoft:'#40352F',
      danger:'#FFB1B9',dangerSoft:'#4B2B37',info:'#A9D4EE',infoSoft:'#2C3746',
      selectionSurface:darkPink,selectionText:roseInk,selectionBorder:'#CB83AC',activeSurface:'#70415A',activeText:'#FFEAF2',
      disabledSurface:'#373240',disabledText:'#B9ACBF',shadow1:keyShadow,shadow2:'2px 2px 0 '+shade,
      shadowFloat:'3px 3px 0 '+shade,radius:2,radiusLg:3
    };
    // Use the same semantic slots, variants, radii and capability gates as the light set.
    // Each tone has its own idle/hover text pairing (in particular the light primary key).
    const rolePaint={chrome:rack,sidebar:rail,surface:paper,elevated:'#302D3D',popover:'#302B3A',control:'#302D3B',floating:'#2B3541'};
    const darkRoles={};
    for(const [id,light] of Object.entries(roles)){
      const r=darkRoles[id]={surface:rolePaint[id],border:id==='sidebar'?'#526A66':id==='surface'?'#50495B':line,text:ink};
      if('radius' in light)Object.assign(r,{radius:light.radius,shadow:light.shadow==='none'?'none':'2px 2px 0 '+shade});
    }
    // Fill, hover, edge, foreground. Quiet/action/selection remain distinguishable
    // even when a disabled or focused field is adjacent to a pink command button.
    const tones={
      shell:[rack,'#383544','#71657A',ink],
      tree:['#293A37','#334B44','#5A7970',mintInk],
      tray:['#2A3338','#34454A','#637779','#D3E6E2'],
      raised:['#3D3449','#494055','#847493','#EADDF6'],
      field:['#22222E','#2C303A','#82768B',ink],
      quiet:['#3A3331','#483D36','#927D70','#F4DEC1'],
      rose:['#60334F','#703F5B','#BE80A3',roseInk],
      primary:[berry,'#FFC0DC','#F8C8E1',darkInk],
      selected:[darkPink,'#72425B','#CD87AD',roseInk],
      active:['#70415A','#784962','#DF97B9','#FFEAF2'],
      info:['#2B3A49','#344A5B','#739CBD','#C9E5F7'],
      success:['#293D33','#344E41','#779A7A','#C5E5B9'],
      danger:['#4A2C38','#603741','#AF7885','#FFD2D9'],
      stratum:['#333041','#3D394D','#716780','#E6DCEF'],
      rail:[rail,'#2B3B3D','#566D68',mintInk],
      base:[paper,'#34323E',line,ink]
    };
    const defaults={tab:'raised',toolbarAction:'rose',toolbarGroup:'tray',panelHeader:'stratum',inspectorHeader:'raised',
      menuItem:'base',chip:'quiet',statusBar:'shell',floatingChrome:'tray',field:'field',treeRow:'tree'};
    const quietTones={toolbarGroup:'tray',panelHeader:'stratum',inspectorHeader:'stratum',menuItem:'base',
      statusBar:'shell',floatingChrome:'tray',field:'field',treeRow:'rail'};
    const variantTones={selected:'selected',active:'active',quiet:'quiet',primary:'primary',secondary:'raised',
      destructive:'danger',danger:'danger',info:'info',success:'success',warning:'quiet'};
    function paint(tone,radius,lifted,name){
      const [surface,surfaceHover,border,text]=tones[tone];
      return {surface,surfaceHover,surfaceActive:tokens.activeSurface,surfaceSelected:darkPink,
        text,textSoft:tone==='primary'?'#4B3343':tone==='active'?'#E4C9D8':softInk,textActive:tokens.activeText,textSelected:roseInk,
        border,borderHover:focus,borderActive:tokens.selectionBorder,indicator:border,radius,
        shadow:name==='selected'?selected:name==='active'?pressed:lifted?keyShadow:'none',
        shadowHover:lifted?'1px 2px 0 '+shade:'none',shadowActive:pressed,shadowSelected:selected};
    }
    const darkComponents={};
    for(const [id,light] of Object.entries(components)){
      const lifted=['toolbarAction','tab','chip'].includes(id);
      const base=darkComponents[id]=paint(defaults[id],light.radius,lifted);
      base.variants={};
      for(const name of Object.keys(light.variants)){
        const tone=(name==='quiet'&&quietTones[id])||variantTones[name];
        base.variants[name]=paint(tone,light.radius,lifted,name);
      }
    }
    return {tokens,appearance:{roles:darkRoles,components:darkComponents},...flatFinish};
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
        ...flatFinish
      },
      dark:nightMode()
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
