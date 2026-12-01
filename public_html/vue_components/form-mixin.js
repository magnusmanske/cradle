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
			me.loading = false ;
			me.updateEditElement() ;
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
