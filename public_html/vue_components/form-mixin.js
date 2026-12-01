'use strict';

// Shared form logic for the subject-based and ShEx-based pages.
// Both pages render the same editable field list and create items in the same
// way, so keeping the logic here avoids the two pages drifting apart.
let CradleFormMixin = {
	data : function () {
		return {
			s : {} ,
			data : {} ,
			lads : [ 'labels' , 'aliases' , 'descriptions' ] ,
			can_create_new_item : false ,
			creation_data : {} ,
			warning_messages : [] ,
			created_items : [] ,
			last_created_item : '' ,
			create_in_progress : false ,
			create_timeout : '' ,
			form_path : '' ,
			is_dirty : false ,
			query_params_applied : false ,
			vue_key_num : 0 ,
			loading : true ,
			error_message : '' ,
			create_item_log_method : '' ,
			load_timeout : ''
		} ;
	} ,
	computed : {
		// One list for the fixed label/alias/description fields plus the
		// properties defined by the form, so the template only has one loop.
		fields : function () {
			let me = this ;
			let ret = [] ;
			$.each ( me.lads , function ( dummy , key ) {
				ret.push ( { key:key , is_lad:true , pv:undefined , mandatory:(key=='labels') , instruction:((me.s.instructions||{})[key]||'') } ) ;
			} ) ;
			$.each ( me.s.props || {} , function ( key , pv ) {
				ret.push ( { key:key , is_lad:false , pv:pv , mandatory:!!pv.mandatory , instruction:(pv.instruction||'') } ) ;
			} ) ;
			return ret ;
		}
	} ,
	methods : {
		beginLoading : function () {
			let me = this ;
			// getItemBatch has no failure callback, so do not spin forever
			me.load_timeout = setTimeout ( function () {
				if ( me.loading ) me.error_message = 'Could not load data from the wiki. Please reload the page.' ;
			} , 15000 ) ;
		} ,
		finishLoading : function () {
			let me = this ;
			clearTimeout ( me.load_timeout ) ;
			me.error_message = '' ;
			let finalize = function () {
				clearTimeout ( me.load_timeout ) ;
				me.error_message = '' ;
				me.loading = false ;
				me.updateEditElement() ;
			} ;
			try {
				me.applyQueryParams ( finalize ) ;
			} catch ( e ) {
				console.log ( e ) ;
				finalize() ;
			}
		} ,
		newElement : function () {
			return { vue_key : ( this.vue_key_num++ ) } ;
		} ,
		initFormData : function () {
			let me = this ;
			me.form_path = ( typeof me.$route != 'undefined' && me.$route ) ? me.$route.path : '' ;
			me.data = {} ;
			me.is_dirty = false ;
			$.each ( me.fields , function ( dummy , f ) {
				me.$set ( me.data , f.key , [ me.newElement() ] ) ;
			} ) ;
			me.applyDefaults() ;
			// A draft may have been saved before the user was sent to OAuth;
			// restore it so logging in does not lose the entered values.
			if ( me.restoreDraft() ) me.is_dirty = true ;
			me.updateEditElement() ;
		} ,
		resetForm : function () {
			this.clearDraft() ;
			this.initFormData() ;
		} ,
		draftKey : function () {
			if ( this.form_path == '' ) return '' ;
			return 'cradle_draft:' + this.form_path ;
		} ,
		saveDraft : function () {
			let key = this.draftKey() ;
			if ( key == '' || !this.is_dirty ) return ;
			try {
				sessionStorage.setItem ( key , JSON.stringify ( {
					ts : Date.now() ,
					data : this.data ,
					vue_key_num : this.vue_key_num
				} ) ) ;
			} catch ( e ) {
				// Storage may be full or disabled; drafts are best-effort only
			}
		} ,
		restoreDraft : function () {
			let me = this ;
			let key = me.draftKey() ;
			if ( key == '' ) return false ;
			try {
				let raw = sessionStorage.getItem ( key ) ;
				if ( !raw ) return false ;
				sessionStorage.removeItem ( key ) ;
				let d = JSON.parse ( raw ) ;
				if ( !d || !d.data || Date.now() - ( d.ts || 0 ) > 6 * 60 * 60 * 1000 ) return false ;
				$.each ( me.fields , function ( dummy , f ) {
					let entries = d.data[f.key] ;
					if ( Array.isArray ( entries ) && entries.length > 0 ) me.$set ( me.data , f.key , entries ) ;
				} ) ;
				// Keep generated vue_keys unique so new rows do not clash
				let max_key = -1 ;
				$.each ( d.data , function ( prop , entries ) {
					$.each ( entries || [] , function ( i , e ) {
						if ( e && typeof e.vue_key == 'number' && e.vue_key > max_key ) max_key = e.vue_key ;
					} ) ;
				} ) ;
				if ( typeof d.vue_key_num == 'number' && d.vue_key_num - 1 > max_key ) max_key = d.vue_key_num - 1 ;
				if ( max_key + 1 > me.vue_key_num ) me.vue_key_num = max_key + 1 ;
				return true ;
			} catch ( e ) {
				return false ;
			}
		} ,
		clearDraft : function () {
			let key = this.draftKey() ;
			if ( key == '' ) return ;
			try {
				sessionStorage.removeItem ( key ) ;
			} catch ( e ) {
				// Ignore
			}
		} ,
		onAddElement : function ( prop ) {
			this.data[prop].push ( this.newElement() ) ;
			this.is_dirty = true ;
			this.updateEditElement() ;
		} ,
		onRemoveElement : function ( prop , num ) {
			this.data[prop].splice ( num , 1 ) ;
			this.is_dirty = true ;
			this.updateEditElement() ;
		} ,
		onDataChanged : function ( d ) {
			var me = this ;
			let entries = me.data[d.prop] ;
			if ( typeof entries == 'undefined' ) return ;
			// Look the row up by its stable key: the numeric index changes when
			// rows are removed, so trusting d.num would update the wrong row.
			let idx = -1 ;
			$.each ( entries , function ( i , e ) {
				if ( e && e.vue_key === d.vue_key ) { idx = i ; return false ; }
			} ) ;
			if ( idx < 0 ) return ;
			entries.splice ( idx , 1 , d ) ;
			me.is_dirty = true ;
			me.updateEditElement() ;
		} ,
		applyDefaults : function () {
			let me = this ;
			let defaults = ( me.s && me.s.defaults ) || {} ;
			$.each ( me.lads , function ( dummy , lad ) {
				let defs = defaults[lad] ;
				if ( !defs ) return ;
				$.each ( defs , function ( lang , text ) {
					text = String ( text ).trim() ;
					if ( text == '' ) return ;
					let entries = me.data[lad] ;
					if ( !entries ) return ;
					// Do not overwrite an existing value in that language
					let found = false ;
					$.each ( entries , function ( i , e ) {
						if ( e && e.statement && e.statement.language == lang && String ( e.statement.value ).trim() != '' ) {
							found = true ;
							return false ;
						}
					} ) ;
					if ( found ) return ;
					// Reuse an empty placeholder row, if there is one
					let placed = false ;
					$.each ( entries , function ( i , e ) {
						if ( e && typeof e.statement == 'undefined' ) {
							me.$set ( e , 'statement' , { language:lang , value:text } ) ;
							me.$set ( e , 'is_valid' , true ) ;
							placed = true ;
							return false ;
						}
					} ) ;
					if ( placed ) return ;
					let ne = me.newElement() ;
					ne.statement = { language:lang , value:text } ;
					ne.is_valid = true ;
					entries.push ( ne ) ;
				} ) ;
			} ) ;
		} ,
		// Query parameters: Pxx=value, label[en]=..., description[en]=..., alias[en]=...
		// Multiple values can be separated with "|".
		queryValues : function ( val ) {
			let ret = [] ;
			let add = function ( v ) {
				if ( v === null || typeof v == 'undefined' ) return ;
				$.each ( String ( v ).split ( '|' ) , function ( dummy , s ) {
					s = String ( s ).trim() ;
					if ( s != '' ) ret.push ( s ) ;
				} ) ;
			} ;
			if ( Array.isArray ( val ) ) $.each ( val , function ( dummy , v ) { add ( v ) ; } ) ;
			else add ( val ) ;
			return ret ;
		} ,
		queryValueToStatement : function ( prop , datatype , pv , raw ) {
			raw = String ( raw ).trim() ;
			if ( raw == '' ) return null ;

			if ( datatype == 'wikibase-item' || /^Q\d+$/.test ( raw ) ) {
				if ( !/^Q\d+$/.test ( raw ) ) return null ;
				if ( typeof pv.hardselect != 'undefined' ) {
					let allowed = String ( pv.hardselect ).split ( ',' ).map ( function ( s ) { return s.trim() ; } ) ;
					if ( allowed.indexOf ( raw ) == -1 ) return null ;
				}
				return {
					mainsnak : { snaktype:'value' , property:prop , datavalue:{ value:{ 'entity-type':'item' , 'numeric-id':parseInt ( raw.replace(/\D/g,'') , 10 ) , id:raw } , type:'wikibase-entityid' } } ,
					type:'statement' , rank:'normal'
				} ;
			}

			if ( datatype == 'monolingualtext' ) {
				let lang = tt.language , text = raw ;
				let m = raw.match ( /^([A-Za-z][A-Za-z0-9_-]*):(.*)$/ ) ;
				if ( m != null ) { lang = m[1].toLowerCase() ; text = m[2] ; }
				text = text.trim() ;
				if ( text == '' ) return null ;
				return {
					mainsnak : { snaktype:'value' , property:prop , datavalue:{ value:{ text:text , language:lang } , type:'monolingualtext' } } ,
					type:'statement' , rank:'normal'
				} ;
			}

			let string_types = [ 'string' , 'external-id' , 'url' , 'commonsMedia' , 'math' , 'musical-notation' , 'geo-shape' , 'tabular-data' ] ;
			if ( string_types.indexOf ( datatype ) != -1 ) {
				return {
					mainsnak : { snaktype:'value' , property:prop , datavalue:{ value:raw , type:'string' } } ,
					type:'statement' , rank:'normal'
				} ;
			}

			// time, quantity, etc. need wbparsevalue below
			return undefined ;
		} ,
		parseValueToStatement : function ( prop , datatype , raw ) {
			return new Promise ( function ( resolve ) {
				if ( datatype == '' ) return resolve ( null ) ;
				$.ajax ( {
					url : config.wikibase_api ,
					data : { action:'wbparsevalue' , datatype:datatype , values:raw , format:'json' , origin:'*' } ,
					dataType : 'json' ,
					timeout : 15000
				} )
				.done ( function ( d ) {
					try {
						let r = d.results && d.results[0] ;
						if ( !r || typeof r.value == 'undefined' ) return resolve ( null ) ;
						resolve ( {
							mainsnak : { snaktype:'value' , property:prop , datavalue:{ value:r.value , type:r.type } } ,
							type:'statement' , rank:'normal'
						} ) ;
					} catch ( e ) {
						resolve ( null ) ;
					}
				} )
				.fail ( function () { resolve ( null ) ; } ) ;
			} ) ;
		} ,
		installQueryStatements : function ( prop , statements ) {
			let me = this ;
			if ( !statements || statements.length == 0 ) return ;
			let entries = [] ;
			$.each ( statements , function ( dummy , st ) {
				let e = me.newElement() ;
				e.statement = st ;
				e.is_valid = true ;
				entries.push ( e ) ;
			} ) ;
			me.$set ( me.data , prop , entries ) ;
		} ,
		applyQueryParams : function ( callback ) {
			let me = this ;
			callback = callback || function () {} ;
			if ( me.query_params_applied ) return callback() ;
			me.query_params_applied = true ;
			let query = ( me.$route && me.$route.query ) ? me.$route.query : {} ;
			if ( !query || Object.keys ( query ).length == 0 ) return callback() ;

			let applied = false ;

			// Term fields: label[en]=..., description[en]=..., alias[en]=...
			let term_entries = { labels:[] , aliases:[] , descriptions:[] } ;
			let term_re = /^(label|description|alias)[\[_]([A-Za-z][A-Za-z0-9_-]*)\]?$/i ;
			$.each ( query , function ( qkey , qval ) {
				let m = String ( qkey ).match ( term_re ) ;
				if ( m == null ) return ;
				let type = m[1].toLowerCase() + 's' ;
				let lang = m[2].toLowerCase() ;
				$.each ( me.queryValues ( qval ) , function ( dummy , text ) {
					text = String ( text ).trim() ;
					if ( text == '' ) return ;
					let e = me.newElement() ;
					e.statement = { language:lang , value:text } ;
					e.is_valid = true ;
					term_entries[type].push ( e ) ;
					applied = true ;
				} ) ;
			} ) ;
			$.each ( term_entries , function ( type , entries ) {
				if ( entries.length > 0 ) me.$set ( me.data , type , entries ) ;
			} ) ;

			// Statement fields: P31=Q5, P577=2022-12-01, ...
			let prop_promises = [] ;
			$.each ( query , function ( qkey , qval ) {
				let m = String ( qkey ).match ( /^(P\d+)$/i ) ;
				if ( m == null ) return ;
				let prop = m[1].toUpperCase() ;
				let pv = ( me.s && me.s.props ) ? me.s.props[prop] : undefined ;
				if ( typeof pv == 'undefined' ) return ; // not in this form
				let item = wd.getItem ( prop ) ;
				let datatype = ( item && item.raw && item.raw.datatype ) ? item.raw.datatype : '' ;
				let values = me.queryValues ( qval ) ;
				if ( values.length == 0 ) return ;

				let sync_statements = [] ;
				let async_promises = [] ;
				$.each ( values , function ( dummy , raw ) {
					let st = me.queryValueToStatement ( prop , datatype , pv , raw ) ;
					if ( st === null ) return ;
					if ( typeof st == 'undefined' ) async_promises.push ( me.parseValueToStatement ( prop , datatype , raw ) ) ;
					else sync_statements.push ( st ) ;
				} ) ;
				if ( sync_statements.length == 0 && async_promises.length == 0 ) return ;

				prop_promises.push ( Promise.all ( async_promises ).then ( function ( results ) {
					let statements = sync_statements.slice() ;
					$.each ( results , function ( dummy , st ) { if ( st ) statements.push ( st ) ; } ) ;
					if ( statements.length > 0 ) {
						me.installQueryStatements ( prop , statements ) ;
						applied = true ;
					}
				} ) ) ;
			} ) ;

			Promise.all ( prop_promises ).then ( function () {
				if ( applied ) me.is_dirty = true ;
				callback() ;
			} ) ;
		} ,
		updateEditElement : function () {
			var me = this ;
			let data = {} ;
			me.warning_messages = [] ;
			me.can_create_new_item = false ;
			let can_create = false ;
			let prop_counter = {} ;
			$.each ( me.data , function ( prop , entries ) {
				$.each ( entries , function ( num , e ) {
					if ( !e || !e.is_valid || typeof e.statement == 'undefined' ) return ;
					if ( -1 !== $.inArray ( prop , me.lads ) ) {
						if ( typeof data[prop] == 'undefined' ) data[prop] = [] ;
						data[prop].push ( e.statement ) ;
					} else {
						if ( typeof data.claims == 'undefined' ) data.claims = [] ;
						if ( typeof prop_counter[prop] == 'undefined' ) prop_counter[prop] = 0 ;
						prop_counter[prop]++ ;
						data.claims.push ( e.statement ) ;
					}
					can_create = true ;
				} ) ;
			} ) ;
			$.each ( me.s.props || {} , function ( prop , v ) {
				if ( !v.mandatory ) return ;
				if ( typeof prop_counter[prop] != 'undefined' ) return ;
				can_create = false ;
				let label = prop ;
				let i = wd.getItem ( prop ) ;
				if ( typeof i != 'undefined' ) label = i.getLabel ( tt.language ) ;
				me.warning_messages.push ( prop + ( label != prop ? ' (' + label + ')' : '' ) + ' is required' ) ;
			} ) ;
			me.creation_data = JSON.parse(JSON.stringify(data)) ;
			if ( typeof data.labels == 'undefined' ) {
				can_create = false ;
				me.warning_messages.push ( "At least one label is required" ) ;
			}
			me.can_create_new_item = can_create ;
			me.saveDraft() ;
		} ,
		doCreateItem : function () {
			var me = this ;
			if ( !me.can_create_new_item || me.create_in_progress ) return ;
			me.create_in_progress = true ;
			me.last_created_item = '' ;
			me.warning_messages = [ 'Creating item…' ] ;
			me.can_create_new_item = false ;
			let command = {
				action:'wbeditentity',
				new:'item',
				data:JSON.stringify(me.creation_data)
			} ;
			$('#working').show() ;
			let params = {
				action:'generic',
				json:JSON.stringify(command) ,
				tool_hashtag:'cradle' ,
				botmode:1
			} ;

			// Do not retry forever if widar keeps failing
			if ( typeof widar != 'undefined' ) widar.maximum_number_of_tries = 3 ;

			let finished = false ;
			let finalize = function ( d ) {
				if ( finished ) return ;
				finished = true ;
				me.create_in_progress = false ;
				clearTimeout ( me.create_timeout ) ;
				me.create_timeout = '' ;
				$('#working').hide() ;
				d = d || {} ;
				if ( d.error != 'OK' || typeof d.res == 'undefined' || typeof d.res.entity == 'undefined' ) {
					console.log ( JSON.parse(JSON.stringify(me.creation_data)) ) ;
					let msg = ( d.error && d.error != 'OK' ) ? d.error : 'Unexpected response from the server.' ;
					me.warning_messages = [ msg ] ;
					me.can_create_new_item = true ;
					return ;
				}
				let q = d.res.entity.id ;
				me.last_created_item = q ;
				me.created_items.unshift ( q ) ;
				me.logCreate() ;
				// Clear the form so the same item is not accidentally created twice
				me.resetForm() ;
				me.warning_messages = [] ;
			} ;

			// widar retries failed requests; if it never calls back (network hang),
			// stop the spinner rather than leaving it spinning forever.
			me.create_timeout = setTimeout ( function () {
				if ( finished ) return ;
				finished = true ;
				me.create_in_progress = false ;
				me.create_timeout = '' ;
				$('#working').hide() ;
				me.warning_messages = [ 'No response from the server. Please reload the page and check your contributions before trying again.' ] ;
			} , 60000 ) ;

			widar.run ( params , finalize ) ;
		} ,
		logCreate : function () {
			let me = this ;
			if ( me.create_item_log_method == '' ) return ;
			$.ajax ( {
				url : 'https://magnustools.toolforge.org/logger/' ,
				data : { tool:'cradle' , method:me.create_item_log_method } ,
				dataType : 'jsonp'
			} ) ;
		} ,
		initializeDataFromItem : function ( q ) {
			// TODO: pre-fill the form from an existing item
			let me = this ;
		} ,
	}
} ;
